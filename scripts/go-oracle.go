//go:build ignore

// Generates a cached token oracle JSON for test/corpus/go.go using Go's stdlib
// go/parser + go/scanner, so Node benchmarks can score Go without requiring a
// Go toolchain or multi-MB Wasm binary at runtime.
//
// Usage:
//   go run scripts/go-oracle.go
//   go run scripts/go-oracle.go --input test/corpus/go.go --output test/corpus/go.tokens.json
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	"go/scanner"
	"go/token"
	"os"
	"runtime"
	"strings"
	"unicode/utf8"
)

type tokenTuple [4]any // [startCodePoint, endCodePoint, bucket, kind]

type cachedLine struct {
	LineIndex     int          `json:"lineIndex"`
	SkippedReason string       `json:"skippedReason,omitempty"`
	Tokens        []tokenTuple `json:"tokens"`
}

type cachedOracle struct {
	Oracle       string       `json:"oracle"`
	GoVersion    string       `json:"goVersion"`
	SourceSHA256 string       `json:"sourceSha256"`
	Lines        []cachedLine `json:"lines"`
}

var predeclaredTypes = map[string]bool{
	"any": true, "bool": true, "byte": true, "comparable": true,
	"complex64": true, "complex128": true, "error": true,
	"float32": true, "float64": true, "int": true, "int8": true,
	"int16": true, "int32": true, "int64": true, "rune": true,
	"string": true, "uint": true, "uint8": true, "uint16": true,
	"uint32": true, "uint64": true, "uintptr": true,
}

var predeclaredConstants = map[string]bool{
	"true": true, "false": true, "iota": true, "nil": true,
}

func markTypeExpr(expr ast.Expr, roles map[token.Pos]string) {
	if expr == nil {
		return
	}
	switch e := expr.(type) {
	case *ast.Ident:
		roles[e.Pos()] = "type"
	case *ast.SelectorExpr:
		roles[e.Sel.Pos()] = "type"
	case *ast.StarExpr:
		markTypeExpr(e.X, roles)
	case *ast.ArrayType:
		markTypeExpr(e.Elt, roles)
	case *ast.Ellipsis:
		markTypeExpr(e.Elt, roles)
	case *ast.MapType:
		markTypeExpr(e.Key, roles)
		markTypeExpr(e.Value, roles)
	case *ast.ChanType:
		markTypeExpr(e.Value, roles)
	case *ast.ParenExpr:
		markTypeExpr(e.X, roles)
	case *ast.UnaryExpr:
		// Type constraint approximation: ~int
		markTypeExpr(e.X, roles)
	case *ast.BinaryExpr:
		// Type constraint union: ~int | ~float64
		markTypeExpr(e.X, roles)
		markTypeExpr(e.Y, roles)
	case *ast.IndexExpr:
		markTypeExpr(e.X, roles)
		markTypeExpr(e.Index, roles)
	case *ast.IndexListExpr:
		markTypeExpr(e.X, roles)
		for _, idx := range e.Indices {
			markTypeExpr(idx, roles)
		}
	case *ast.StructType:
		if e.Fields != nil {
			for _, f := range e.Fields.List {
				markTypeExpr(f.Type, roles)
			}
		}
	case *ast.InterfaceType:
		if e.Methods != nil {
			for _, m := range e.Methods.List {
				if len(m.Names) == 0 {
					markTypeExpr(m.Type, roles)
				} else {
					for _, n := range m.Names {
						roles[n.Pos()] = "fn"
					}
					markTypeExpr(m.Type, roles)
				}
			}
		}
	case *ast.FuncType:
		markFuncType(e, roles)
	}
}

func markFuncType(ft *ast.FuncType, roles map[token.Pos]string) {
	if ft == nil {
		return
	}
	if ft.TypeParams != nil {
		for _, f := range ft.TypeParams.List {
			for _, n := range f.Names {
				roles[n.Pos()] = "type"
			}
			markTypeExpr(f.Type, roles)
		}
	}
	if ft.Params != nil {
		for _, f := range ft.Params.List {
			markTypeExpr(f.Type, roles)
		}
	}
	if ft.Results != nil {
		for _, f := range ft.Results.List {
			markTypeExpr(f.Type, roles)
		}
	}
}

func collectIdentRoles(file *ast.File) (roles map[token.Pos]string, selectorSels map[token.Pos]bool, fieldNames map[token.Pos]bool) {
	roles = make(map[token.Pos]string)
	selectorSels = make(map[token.Pos]bool)
	fieldNames = make(map[token.Pos]bool)

	ast.Inspect(file, func(n ast.Node) bool {
		switch node := n.(type) {
		case *ast.FuncDecl:
			roles[node.Name.Pos()] = "fn"
			if node.Recv != nil {
				for _, f := range node.Recv.List {
					markTypeExpr(f.Type, roles)
				}
			}
			markFuncType(node.Type, roles)
		case *ast.FuncLit:
			markFuncType(node.Type, roles)
		case *ast.TypeSpec:
			roles[node.Name.Pos()] = "type"
			if node.TypeParams != nil {
				for _, f := range node.TypeParams.List {
					for _, name := range f.Names {
						roles[name.Pos()] = "type"
					}
					markTypeExpr(f.Type, roles)
				}
			}
			markTypeExpr(node.Type, roles)
		case *ast.ValueSpec:
			markTypeExpr(node.Type, roles)
		case *ast.CompositeLit:
			markTypeExpr(node.Type, roles)
			switch node.Type.(type) {
			case *ast.MapType, *ast.ArrayType:
				// Map/array/slice literal keys are value expressions, not struct field names.
			default:
				for _, elt := range node.Elts {
					if kv, ok := elt.(*ast.KeyValueExpr); ok {
						if id, ok := kv.Key.(*ast.Ident); ok {
							fieldNames[id.Pos()] = true
						}
					}
				}
			}
		case *ast.TypeAssertExpr:
			markTypeExpr(node.Type, roles)
		case *ast.TypeSwitchStmt:
			if node.Body != nil {
				for _, stmt := range node.Body.List {
					if cc, ok := stmt.(*ast.CaseClause); ok {
						for _, expr := range cc.List {
							if id, ok := expr.(*ast.Ident); ok && id.Name == "nil" {
								continue
							}
							markTypeExpr(expr, roles)
						}
					}
				}
			}
		case *ast.CallExpr:
			// Unwrap generic instantiation f[T](...)
			fun := node.Fun
			switch f := fun.(type) {
			case *ast.IndexExpr:
				markTypeExpr(f.Index, roles)
				fun = f.X
			case *ast.IndexListExpr:
				for _, idx := range f.Indices {
					markTypeExpr(idx, roles)
				}
				fun = f.X
			}
			switch f := fun.(type) {
			case *ast.Ident:
				if predeclaredTypes[f.Name] {
					roles[f.Pos()] = "type"
				} else {
					roles[f.Pos()] = "fn"
				}
			case *ast.SelectorExpr:
				roles[f.Sel.Pos()] = "fn"
			case *ast.ArrayType, *ast.MapType, *ast.ChanType, *ast.StarExpr, *ast.ParenExpr:
				// Type conversions like []byte(x)
				markTypeExpr(f, roles)
			}
			// Builtins whose first argument is a type: make(T, ...), new(T)
			if id, ok := fun.(*ast.Ident); ok && (id.Name == "make" || id.Name == "new") && len(node.Args) > 0 {
				markTypeExpr(node.Args[0], roles)
			}
		case *ast.SelectorExpr:
			selectorSels[node.Sel.Pos()] = true
		case *ast.StructType:
			if node.Fields != nil {
				for _, f := range node.Fields.List {
					for _, name := range f.Names {
						fieldNames[name.Pos()] = true
					}
				}
			}
		}
		return true
	})

	return roles, selectorSels, fieldNames
}

func byteColToCodePoint(line string, byteCol int) int {
	if byteCol < 0 {
		return 0
	}
	if byteCol > len(line) {
		byteCol = len(line)
	}
	return utf8.RuneCountInString(line[:byteCol])
}

func main() {
	inPath := flag.String("input", "test/corpus/go.go", "input Go corpus file")
	outPath := flag.String("output", "test/corpus/go.tokens.json", "output cached oracle JSON file")
	flag.Parse()

	rawBytes, err := os.ReadFile(*inPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "read %s: %v\n", *inPath, err)
		os.Exit(1)
	}
	normalized := strings.ReplaceAll(string(rawBytes), "\r\n", "\n")
	src := []byte(normalized)

	sum := sha256.Sum256(src)
	shaHex := hex.EncodeToString(sum[:])

	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, *inPath, src, parser.ParseComments)
	if err != nil {
		fmt.Fprintf(os.Stderr, "parse %s: %v\n", *inPath, err)
		os.Exit(1)
	}

	roles, selectorSels, fieldNames := collectIdentRoles(file)

	textLines := strings.Split(normalized, "\n")
	lines := make([]cachedLine, len(textLines))
	for i := range textLines {
		lines[i] = cachedLine{LineIndex: i, Tokens: []tokenTuple{}}
	}

	var s scanner.Scanner
	tf := fset.File(file.Pos())
	s.Init(tf, src, nil, scanner.ScanComments)

	for {
		pos, tok, lit := s.Scan()
		if tok == token.EOF {
			break
		}
		// Skip implicit semicolons inserted by Go's scanner at line endings.
		if tok == token.SEMICOLON && lit == "\n" {
			continue
		}

		p := tf.Position(pos)
		lineIdx := p.Line - 1
		if lineIdx < 0 || lineIdx >= len(textLines) {
			continue
		}
		lineText := textLines[lineIdx]
		text := lit
		if text == "" {
			text = tok.String()
		}
		firstLineText := text
		extraLines := 0
		if nl := strings.IndexByte(text, '\n'); nl >= 0 {
			firstLineText = text[:nl]
			extraLines = strings.Count(text, "\n")
		}
		startByte := p.Column - 1
		endByte := startByte + len(firstLineText)
		startCp := byteColToCodePoint(lineText, startByte)
		endCp := byteColToCodePoint(lineText, endByte)

		var bucket, kind string
		switch {
		case tok == token.COMMENT:
			bucket, kind = "cmt", "comment"
		case tok == token.STRING || tok == token.CHAR:
			bucket, kind = "str", "string"
		case tok == token.INT || tok == token.FLOAT || tok == token.IMAG:
			bucket, kind = "num", "number"
		case tok.IsKeyword():
			bucket, kind = "kw", "keyword"
		case tok.IsOperator():
			bucket, kind = "op", "operator"
		case tok == token.IDENT:
			if role, ok := roles[pos]; ok {
				bucket, kind = role, role
			} else if predeclaredConstants[lit] && !selectorSels[pos] && !fieldNames[pos] {
				bucket, kind = "num", "constant.builtin"
			} else {
				bucket, kind = "plain", "identifier"
			}
		default:
			bucket, kind = "plain", tok.String()
		}

		lines[lineIdx].Tokens = append(lines[lineIdx].Tokens, tokenTuple{startCp, endCp, bucket, kind})

		if extraLines > 0 {
			reason := "multiline-string"
			if tok == token.COMMENT {
				reason = "multiline-comment"
			}
			for offset := 1; offset <= extraLines && lineIdx+offset < len(lines); offset++ {
				lines[lineIdx+offset].SkippedReason = reason
			}
		}
	}

	out := cachedOracle{
		Oracle:       "go/parser",
		GoVersion:    runtime.Version(),
		SourceSHA256: shaHex,
		Lines:        lines,
	}

	encoded, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		fmt.Fprintf(os.Stderr, "marshal json: %v\n", err)
		os.Exit(1)
	}
	encoded = append(encoded, '\n')
	if err := os.WriteFile(*outPath, encoded, 0o644); err != nil {
		fmt.Fprintf(os.Stderr, "write %s: %v\n", *outPath, err)
		os.Exit(1)
	}
	fmt.Printf("Wrote %s (%d lines, sha256=%s)\n", *outPath, len(lines), shaHex[:12])
}
