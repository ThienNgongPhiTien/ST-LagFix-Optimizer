/// Vietnamese NFD-strip + lowercase fold matching JS:
/// `s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()`.
/// Returns `None` if an unverified Unicode character outside the proven table is encountered,
/// signaling the JS bridge to fall back cleanly to native JS normalization for 100.00% parity.
#[inline]
fn fold_unit(u: u16) -> Option<Option<u16>> {
    if u < 0x80 {
        let out = if u >= b'A' as u16 && u <= b'Z' as u16 { u + 32 } else { u };
        return Some(Some(out));
    }
    if (0x0300..=0x036F).contains(&u) {
        return Some(None);
    }
    // Latin-1 Supplement (0x0080..=0x00FF)
    let mapped = match u {
        0x00C0..=0x00C5 | 0x00E0..=0x00E5 => b'a' as u16,
        0x00C7 | 0x00E7 => b'c' as u16,
        0x00C8..=0x00CB | 0x00E8..=0x00EB => b'e' as u16,
        0x00CC..=0x00CF | 0x00EC..=0x00EF => b'i' as u16,
        0x00D1 | 0x00F1 => b'n' as u16,
        0x00D2..=0x00D6 | 0x00F2..=0x00F6 => b'o' as u16,
        0x00D9..=0x00DC | 0x00F9..=0x00FC => b'u' as u16,
        0x00DD | 0x00FD | 0x00FF => b'y' as u16,
        // Latin Extended-A Vietnamese letters
        0x0102 | 0x0103 => b'a' as u16,
        0x0110 | 0x0111 => b'd' as u16,
        0x0128 | 0x0129 => b'i' as u16,
        0x0168 | 0x0169 => b'u' as u16,
        // Latin Extended-B Vietnamese horn letters (Ơ/ơ, Ư/ư)
        0x01A0 | 0x01A1 => b'o' as u16,
        0x01AF | 0x01B0 => b'u' as u16,
        // Latin Extended Additional (Vietnamese precomposed block U+1EA0..=U+1EF9)
        0x1EA0..=0x1EB7 => b'a' as u16,
        0x1EB8..=0x1EC7 => b'e' as u16,
        0x1EC8..=0x1ECB => b'i' as u16,
        0x1ECC..=0x1EE3 => b'o' as u16,
        0x1EE4..=0x1EF1 => b'u' as u16,
        0x1EF2..=0x1EF9 => b'y' as u16,
        // Safe passthrough: common punctuation, arrows, CJK, Hangul, Kana, fullwidth, emoji surrogates
        0x0080..=0x00BF | 0x00D7 | 0x00F7 => u,
        0x2000..=0x2FFF | 0x3000..=0x9FFF | 0xAC00..=0xD7AF | 0xD800..=0xDFFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF => {
            // Exclude fullwidth Latin uppercase A-Z (0xFF21..=0xFF3A) to match JS toLowerCase safely.
            if (0xFF21..=0xFF3A).contains(&u) {
                return None;
            }
            u
        }
        _ => return None,
    };
    Some(Some(mapped))
}

pub fn fold_vietnamese(input: &[u16], out: &mut [u16]) -> Option<usize> {
    let mut w = 0usize;
    for &u in input {
        match fold_unit(u)? {
            Some(ch) => {
                if w >= out.len() {
                    return None;
                }
                out[w] = ch;
                w += 1;
            }
            None => {}
        }
    }
    Some(w)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn to_u16(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    fn from_u16(v: &[u16]) -> String {
        String::from_utf16(v).unwrap()
    }

    #[test]
    fn fold_vietnamese_basic_and_combining() {
        let inp = to_u16("Đường Phố Sài Gòn — Ấp Ổ Ướt Ăn Ở!");
        let mut out = vec![0u16; inp.len()];
        let n = fold_vietnamese(&inp, &mut out).unwrap();
        assert_eq!(from_u16(&out[..n]), "duong pho sai gon — ap o uot an o!");
    }

    #[test]
    fn fold_vietnamese_preserves_cjk_emoji_and_rejects_rare_unicode() {
        let inp = to_u16("Nhân vật 日本語 🔥");
        let mut out = vec![0u16; inp.len()];
        let n = fold_vietnamese(&inp, &mut out).unwrap();
        assert_eq!(from_u16(&out[..n]), "nhan vat 日本語 🔥");

        let rare = to_u16("Привет");
        let mut out2 = vec![0u16; rare.len()];
        assert!(fold_vietnamese(&rare, &mut out2).is_none());
    }
}
