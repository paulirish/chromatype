// ChromaType Go Corpus: real-world font compiler service, generics, concurrency, & adversarial lexing
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	_ "image/png"
	"sync"
	"time"
)

const (
	MaxRetries     = 5
	DefaultTimeout = 12.5
	HexMask        = 0xDEAD_BEEF
	BinFlags       = 0b_1010_0101
	OctMode        = 0o755
	LegacyOctMode  = 0600
	SciEpsilon     = 1.5e-6
)

const (
	FlagNone uint64 = 1 << iota
	FlagCompact
	FlagVariable
	FlagWoff2
)

var ErrUnsupportedScheme = errors.New("unsupported scheme")

type Numeric interface {
	~int | ~int64 | ~float64
}

type FontArtifact struct {
	FamilyName string            `json:"family_name"`
	SizeBytes  int               `json:"size_bytes"`
	Languages  []string          `json:"languages,omitempty"`
	Checksum   *string           `json:"checksum"`
	Metadata   map[string]string `json:"metadata"`
	OK         bool              `json:"ok"`
}

func (f FontArtifact) SizeKB() float64 {
	return float64(f.SizeBytes) / 1024.0
}

func (f *FontArtifact) Summary() string {
	raw := `bytes: %d`
	return fmt.Sprintf("%s -> "+raw+" (%.2f KB)", f.FamilyName, f.SizeBytes, f.SizeKB())
}

func ParseArtifact(raw []byte) (FontArtifact, error) {
	var out FontArtifact
	if err := json.Unmarshal(raw, &out); err != nil {
		return FontArtifact{}, fmt.Errorf("decode artifact: %w", err)
	}
	return out, nil
}

type CacheStore[K comparable, V any] struct {
	mu       sync.RWMutex
	items    map[K]V
	capacity int
}

func NewCacheStore[K comparable, V any](capacity int) *CacheStore[K, V] {
	return &CacheStore[K, V]{items: make(map[K]V, capacity), capacity: capacity}
}

func (c *CacheStore[K, V]) Get(key K) (V, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	v, ok := c.items[key]
	return v, ok
}

func (c *CacheStore[K, V]) Put(key K, val V) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, exists := c.items[key]; !exists && len(c.items) >= c.capacity {
		return false
	}
	c.items[key] = val
	return true
}

func MapItems[T comparable, R any](xs []T, fn func(T) R) []R {
	out := make([]R, 0, len(xs))
	for _, x := range xs {
		out = append(out, fn(x))
	}
	return out
}

func SumValues[T Numeric](vals ...T) T {
	var total T
	for i := range len(vals) {
		total += vals[i]
	}
	return total
}

func classifyStatus(code int, v any) string {
	switch code {
	case 200, 201:
		return "ok"
	case 204:
		fallthrough
	case 404:
		return "not_found"
	default:
		if code >= 500 {
			return fmt.Sprintf("server_error:%d", code)
		}
	}
	switch t := v.(type) {
	case string:
		return t
	case error:
		return t.Error()
	case nil:
		return "nil"
	default:
		return fmt.Sprintf("%T", t)
	}
}

func fetchWithSelect(ctx context.Context, ch <-chan string, timeout time.Duration) (string, error) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	// Comment with apostrophe: don't break on "quotes", `raw`, or func foo() {}
	select {
	case msg := <-ch:
		return msg, nil
	case <-timer.C:
		return "", /* inline "str" func */ context.DeadlineExceeded
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func adversarialLiterals() (string, complex128, bool) {
	escaped := "say \"hi\" // not cmt \\ \x41 \u2713"
	runes := []rune{'a', '\'', '\\', '\n', '\x7f', '\u0041', '\U0001F600'}
	// In Go raw strings, backslash has NO special meaning so `\` closes immediately.
	rawClose := `\` + "ok" + ` // still str`
	blockEdge := /*/*/ 42
	ints := 4_2 + 0b_1010 + 0B1100 + 0o600 + 0O_755 + 0xBad_Face + 0XFF
	floats := 0. + 72.40 + 1.e+0 + .25 + .12345E+5 + 0x1p-2 + 0x2.p10 + 0X.8p-0 + 0x1.Fp+0
	hexSub := 0x15e-2
	imagSum := 0i + 2i + 0o123i + 0xabci + 0.i + .25i + 0x1p-2i
	// Identifier boundary guards
	func_count := blockEdge + ints + hexSub
	guardSum := len(runes) + func_count + cap(runes)
	ok := guardSum > 0 && floats > 0 && true != false
	return escaped + rawClose, imagSum, ok
}
