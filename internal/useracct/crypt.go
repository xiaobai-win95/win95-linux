// Package useracct manages local user accounts (passwd/shadow/group) and
// password hashing for the Windows 95 Linux installer and desktop.
package useracct

import (
	"crypto/rand"
	"crypto/sha512"
	"strings"
)

const cryptAlphabet = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

// sha512CryptOrder is the byte permutation used by SHA-512 crypt base64.
var sha512CryptOrder = [][3]int{
	{0, 21, 42}, {22, 43, 1}, {44, 2, 23}, {3, 24, 45},
	{25, 46, 4}, {47, 5, 26}, {6, 27, 48}, {28, 49, 7},
	{50, 8, 29}, {9, 30, 51}, {31, 52, 10}, {53, 11, 32},
	{12, 33, 54}, {34, 55, 13}, {56, 14, 35}, {15, 36, 57},
	{37, 58, 16}, {59, 17, 38}, {18, 39, 60}, {40, 61, 19},
	{62, 20, 41},
}

// HashPassword produces a SHA-512 crypt hash ($6$...) for the given password.
func HashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	for i := range salt {
		salt[i] = cryptAlphabet[int(raw[i])%len(cryptAlphabet)]
	}
	return sha512Crypt(password, string(salt), 5000), nil
}

// VerifyPassword reports whether password matches a SHA-512 crypt hash.
func VerifyPassword(hashed, password string) bool {
	if hashed == "" || hashed[0] != '$' {
		return false
	}
	// $6$[rounds=N$]salt$hash
	rest := hashed[len("$6$"):]
	rounds := 5000
	if strings.HasPrefix(rest, "rounds=") {
		idx := strings.IndexByte(rest, '$')
		if idx < 0 {
			return false
		}
		n := 0
		for _, c := range rest[len("rounds="):idx] {
			if c < '0' || c > '9' {
				return false
			}
			n = n*10 + int(c-'0')
			if n > 100000000 {
				return false
			}
		}
		if n < 1000 {
			n = 1000
		}
		rounds = n
		rest = rest[idx+1:]
	}
	sep := strings.IndexByte(rest, '$')
	if sep < 0 {
		return false
	}
	salt := rest[:sep]
	if len(salt) > 16 {
		salt = salt[:16]
	}
	want := sha512Crypt(password, salt, rounds)
	return subtleEqual(want, hashed)
}

func subtleEqual(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	var v byte
	for i := 0; i < len(a); i++ {
		v |= a[i] ^ b[i]
	}
	return v == 0
}

// sha512Crypt implements the SHA-512 crypt(3) scheme (as used by glibc and
// BusyBox cryptpw).
func sha512Crypt(password, salt string, rounds int) string {
	if rounds <= 0 {
		rounds = 5000
	}
	pw := []byte(password)
	sa := []byte(salt)
	if len(sa) > 16 {
		sa = sa[:16]
	}

	// B = SHA512(password || salt || password)
	h := sha512.New()
	h.Write(pw)
	h.Write(sa)
	h.Write(pw)
	b := h.Sum(nil)

	// A = SHA512(password || salt || ...)
	h = sha512.New()
	h.Write(pw)
	h.Write(sa)
	for cnt := len(pw); cnt > 0; cnt -= 64 {
		n := cnt
		if n > 64 {
			n = 64
		}
		h.Write(b[:n])
	}
	for cnt := len(pw); cnt > 0; cnt >>= 1 {
		if cnt&1 != 0 {
			h.Write(b)
		} else {
			h.Write(pw)
		}
	}
	alt := h.Sum(nil)

	// P = password repeated, hashed
	hp := sha512.New()
	for i := 0; i < len(pw); i++ {
		hp.Write(pw)
	}
	pt := hp.Sum(nil)
	p := make([]byte, 0, len(pw))
	for len(p) < len(pw) {
		n := len(pw) - len(p)
		if n > 64 {
			n = 64
		}
		p = append(p, pt[:n]...)
	}

	// S = salt repeated (16 + alt[0]) times, hashed
	hs := sha512.New()
	for i := 0; i < 16+int(alt[0]); i++ {
		hs.Write(sa)
	}
	st := hs.Sum(nil)
	s := make([]byte, 0, len(sa))
	for len(s) < len(sa) {
		n := len(sa) - len(s)
		if n > 64 {
			n = 64
		}
		s = append(s, st[:n]...)
	}

	digest := alt
	for i := 0; i < rounds; i++ {
		h := sha512.New()
		if i&1 != 0 {
			h.Write(p)
		} else {
			h.Write(digest)
		}
		if i%3 != 0 {
			h.Write(s)
		}
		if i%7 != 0 {
			h.Write(p)
		}
		if i&1 != 0 {
			h.Write(digest)
		} else {
			h.Write(p)
		}
		digest = h.Sum(nil)
	}

	var out strings.Builder
	out.WriteString("$6$")
	if rounds != 5000 {
		out.WriteString("rounds=")
		out.WriteString(itoa(rounds))
		out.WriteByte('$')
	}
	out.Write(sa)
	out.WriteByte('$')

	for _, idx := range sha512CryptOrder {
		w := uint32(digest[idx[0]])<<16 | uint32(digest[idx[1]])<<8 | uint32(digest[idx[2]])
		for i := 0; i < 4; i++ {
			out.WriteByte(cryptAlphabet[w&0x3f])
			w >>= 6
		}
	}
	w := uint32(digest[63])
	for i := 0; i < 2; i++ {
		out.WriteByte(cryptAlphabet[w&0x3f])
		w >>= 6
	}
	return out.String()
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
