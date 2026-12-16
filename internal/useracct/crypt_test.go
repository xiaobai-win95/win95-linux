package useracct

import "testing"

func TestSHA512CryptVectors(t *testing.T) {
	// Reference vectors generated with: openssl passwd -6 -salt <salt> <password>
	cases := []struct {
		password string
		salt     string
		want     string
	}{
		{"123456", "abcdefgh", "$6$abcdefgh$fsQAa16ibv7N/pkIMTWAm9JGNGOIC4zzMpCqrfg2f6e5sTkTI49pdvKD4Wjy8PO6mzddXEf0oICL6PtgHim/F."},
		{"password", "saltstring", "$6$saltstring$adDbXsJjcDlq2662QPgd.tkSOVmnG9Tt3oXl4HR60SusC3AGjirnDenVZp3DGwLwqy6iYKCzannhaX9DR72nN1"},
	}
	for _, c := range cases {
		got := sha512Crypt(c.password, c.salt, 5000)
		if got != c.want {
			t.Errorf("sha512Crypt(%q, %q) = %q, want %q", c.password, c.salt, got, c.want)
		}
		if !VerifyPassword(c.want, c.password) {
			t.Errorf("VerifyPassword(%q, %q) = false", c.want, c.password)
		}
		if VerifyPassword(c.want, c.password+"x") {
			t.Errorf("VerifyPassword accepted wrong password for %q", c.password)
		}
	}
}

func TestHashPasswordRoundTrip(t *testing.T) {
	h, err := HashPassword("你好，世界!")
	if err != nil {
		t.Fatal(err)
	}
	if len(h) < 20 || h[0:3] != "$6$" {
		t.Fatalf("unexpected hash format: %q", h)
	}
	if !VerifyPassword(h, "你好，世界!") {
		t.Fatalf("round-trip verification failed for %q", h)
	}
	if VerifyPassword(h, "wrong") {
		t.Fatalf("wrong password accepted")
	}
}
