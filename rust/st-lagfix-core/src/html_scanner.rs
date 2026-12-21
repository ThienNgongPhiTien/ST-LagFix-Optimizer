#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BlockSpan {
    pub start: u32,
    pub end: u32,
    pub sep_len: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HeavyHold {
    pub index: u32,
    pub tag_code: u32,
}

pub const TAG_COMMENT: u32 = 0;
pub const TAG_DOCTYPE: u32 = 1;
pub const TAG_HTML: u32 = 2;
pub const TAG_STYLE: u32 = 3;
pub const TAG_SCRIPT: u32 = 4;
pub const TAG_IFRAME: u32 = 5;
pub const TAG_SVG: u32 = 6;
pub const TAG_HEAD: u32 = 7;

#[inline]
fn ascii_lower(ch: u16) -> u16 {
    if ch >= b'A' as u16 && ch <= b'Z' as u16 { ch + 32 } else { ch }
}

#[inline]
fn is_tag_name_start(ch: u16) -> bool {
    (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122)
}

#[inline]
fn is_tag_name_char(ch: u16) -> bool {
    (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57) || ch == 45 || ch == 95 || ch == 58
}

fn eq_ascii_ci(slice: &[u16], lit: &[u8]) -> bool {
    if slice.len() != lit.len() {
        return false;
    }
    for i in 0..lit.len() {
        if ascii_lower(slice[i]) != lit[i] as u16 {
            return false;
        }
    }
    true
}

fn starts_with_ascii_ci(text: &[u16], pos: usize, lit: &[u8]) -> bool {
    if pos + lit.len() > text.len() {
        return false;
    }
    for i in 0..lit.len() {
        if ascii_lower(text[pos + i]) != lit[i] as u16 {
            return false;
        }
    }
    true
}

fn starts_with_ascii(text: &[u16], pos: usize, lit: &[u8]) -> bool {
    if pos + lit.len() > text.len() {
        return false;
    }
    for i in 0..lit.len() {
        if text[pos + i] != lit[i] as u16 {
            return false;
        }
    }
    true
}

fn contains_ascii_ci(text: &[u16], start: usize, lit: &[u8]) -> bool {
    if lit.is_empty() {
        return true;
    }
    if start + lit.len() > text.len() {
        return false;
    }
    let last = text.len() - lit.len();
    let first = lit[0] as u16;
    let mut i = start;
    while i <= last {
        if ascii_lower(text[i]) == first && starts_with_ascii_ci(text, i, lit) {
            return true;
        }
        i += 1;
    }
    false
}

fn find_u16(text: &[u16], start: usize, needle: u16) -> Option<usize> {
    let mut i = start;
    while i < text.len() {
        if text[i] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn find_run_u16(text: &[u16], start: usize, ch: u16, count: usize) -> Option<usize> {
    if count == 0 {
        return Some(start);
    }
    if start + count > text.len() {
        return None;
    }
    let last = text.len() - count;
    let mut i = start;
    while i <= last {
        if text[i] == ch {
            let mut ok = true;
            for k in 1..count {
                if text[i + k] != ch {
                    ok = false;
                    break;
                }
            }
            if ok {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

fn find_comment_end(text: &[u16], start: usize) -> Option<usize> {
    if start + 3 > text.len() {
        return None;
    }
    let last = text.len() - 3;
    let mut i = start;
    while i <= last {
        if text[i] == b'-' as u16 && text[i + 1] == b'-' as u16 && text[i + 2] == b'>' as u16 {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn find_blank_lf_or_crlf(text: &[u16], start: usize) -> Option<usize> {
    let mut i = start;
    while i + 1 < text.len() {
        if text[i] == 10 && text[i + 1] == 10 {
            return Some(i);
        }
        if text[i] == 13 && i + 3 < text.len() && text[i + 1] == 10 && text[i + 2] == 13 && text[i + 3] == 10 {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn is_void_tag(name: &[u16]) -> bool {
    eq_ascii_ci(name, b"area")
        || eq_ascii_ci(name, b"base")
        || eq_ascii_ci(name, b"br")
        || eq_ascii_ci(name, b"col")
        || eq_ascii_ci(name, b"embed")
        || eq_ascii_ci(name, b"hr")
        || eq_ascii_ci(name, b"img")
        || eq_ascii_ci(name, b"input")
        || eq_ascii_ci(name, b"link")
        || eq_ascii_ci(name, b"meta")
        || eq_ascii_ci(name, b"param")
        || eq_ascii_ci(name, b"source")
        || eq_ascii_ci(name, b"track")
        || eq_ascii_ci(name, b"wbr")
}

fn is_outer_prose_tag(name: &[u16]) -> bool {
    eq_ascii_ci(name, b"content")
        || eq_ascii_ci(name, b"maintext")
        || eq_ascii_ci(name, b"story")
        || eq_ascii_ci(name, b"response")
        || eq_ascii_ci(name, b"prose")
}

fn is_inner_prose_tag(name: &[u16]) -> bool {
    eq_ascii_ci(name, b"div")
        || eq_ascii_ci(name, b"section")
        || eq_ascii_ci(name, b"article")
        || eq_ascii_ci(name, b"main")
        || eq_ascii_ci(name, b"blockquote")
}

fn is_safe_block_wrapper(name: &[u16]) -> bool {
    is_outer_prose_tag(name) || is_inner_prose_tag(name)
}

fn heavy_tag_code(name: &[u16]) -> Option<u32> {
    if eq_ascii_ci(name, b"style") { return Some(TAG_STYLE); }
    if eq_ascii_ci(name, b"script") { return Some(TAG_SCRIPT); }
    if eq_ascii_ci(name, b"iframe") { return Some(TAG_IFRAME); }
    if eq_ascii_ci(name, b"svg") { return Some(TAG_SVG); }
    if eq_ascii_ci(name, b"html") { return Some(TAG_HTML); }
    if eq_ascii_ci(name, b"head") { return Some(TAG_HEAD); }
    None
}

fn is_js_whitespace(u: u16) -> bool {
    matches!(u, 0x09 | 0x0A | 0x0B | 0x0C | 0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

fn has_non_whitespace(slice: &[u16]) -> bool {
    slice.iter().any(|&u| !is_js_whitespace(u))
}

fn eq_tag_lower(a: &[u16], b: &[u16]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    for i in 0..a.len() {
        if ascii_lower(a[i]) != ascii_lower(b[i]) {
            return false;
        }
    }
    true
}

pub fn scan_stream_blocks(text: &[u16], out: &mut [BlockSpan]) -> Option<usize> {
    let len = text.len();
    if len == 0 {
        return Some(0);
    }

    let mut tag_stack: Vec<(usize, usize)> = Vec::new();
    let mut fence_char: u16 = 0;
    let mut fence_len: usize = 0;
    let mut count = 0usize;
    let mut block_start = 0usize;
    let mut i = 0usize;
    let mut at_line_start = true;

    while i < len {
        if at_line_start {
            let mut p = i;
            let mut spaces = 0usize;
            while p < len && text[p] == 32 && spaces < 3 {
                p += 1;
                spaces += 1;
            }
            let fc = if p < len { text[p] } else { 0 };
            if fc == 96 || fc == 126 {
                let mut run = 0usize;
                while p + run < len && text[p + run] == fc {
                    run += 1;
                }
                if run >= 3 {
                    let line_end = find_u16(text, p + run, 10);
                    let eol = line_end.unwrap_or(len);
                    if fence_char == 0 {
                        let has_bt = fc == 96 && find_u16(&text[p + run..eol], 0, 96).is_some();
                        if !has_bt {
                            fence_char = fc;
                            fence_len = run;
                            i = line_end.map(|x| x + 1).unwrap_or(len);
                            at_line_start = true;
                            continue;
                        }
                    } else if fc == fence_char && run >= fence_len {
                        let mut q = p + run;
                        while q < len && (text[q] == 32 || text[q] == 9) {
                            q += 1;
                        }
                        if q >= len || text[q] == 10 || text[q] == 13 {
                            fence_char = 0;
                            fence_len = 0;
                            if let Some(le) = line_end {
                                i = if le > 0 && text[le - 1] == 13 { le - 1 } else { le };
                                at_line_start = false;
                            } else {
                                i = len;
                                at_line_start = true;
                            }
                            continue;
                        }
                    }
                }
            }
            at_line_start = false;
        }

        let ch = text[i];

        if fence_char != 0 {
            if ch == 10 {
                at_line_start = true;
            }
            i += 1;
            continue;
        }

        if ch == 96 {
            let mut run = 1usize;
            while i + run < len && text[i + run] == 96 {
                run += 1;
            }
            if let Some(close_idx) = find_run_u16(text, i + run, 96, run) {
                let blank_idx = find_blank_lf_or_crlf(text, i + run);
                if blank_idx.is_none() || close_idx < blank_idx.unwrap() {
                    i = close_idx + run;
                    continue;
                }
            }
            i += run;
            continue;
        }

        if ch == 60 {
            if starts_with_ascii(text, i, b"<!--") {
                if let Some(end_c) = find_comment_end(text, i + 4) {
                    i = end_c + 3;
                    continue;
                } else {
                    break;
                }
            }
            let next_ch = if i + 1 < len { text[i + 1] } else { 0 };
            if next_ch == 47 {
                let mut p = i + 2;
                if p < len && is_tag_name_start(text[p]) {
                    let name_start = p;
                    while p < len && is_tag_name_char(text[p]) {
                        p += 1;
                    }
                    if let Some(close_gt) = find_u16(text, p, 62) {
                        let tag_slice = &text[name_start..p];
                        let mut found = None;
                        for s in (0..tag_stack.len()).rev() {
                            let (ts, te) = tag_stack[s];
                            if eq_tag_lower(&text[ts..te], tag_slice) {
                                found = Some(s);
                                break;
                            }
                        }
                        if let Some(idx) = found {
                            tag_stack.truncate(idx);
                        }
                        i = close_gt + 1;
                        continue;
                    }
                }
            } else if is_tag_name_start(next_ch) {
                let mut p = i + 1;
                while p < len && is_tag_name_char(text[p]) {
                    p += 1;
                }
                let after = if p < len { text[p] } else { 0 };
                if matches!(after, 62 | 32 | 9 | 10 | 13 | 47) {
                    let mut q = p;
                    let mut in_quote: u16 = 0;
                    while q < len {
                        let qc = text[q];
                        if in_quote != 0 {
                            if qc == in_quote {
                                in_quote = 0;
                            }
                        } else if qc == 34 || qc == 39 {
                            in_quote = qc;
                        } else if qc == 62 {
                            break;
                        }
                        q += 1;
                    }
                    if q >= len {
                        break;
                    }
                    let tag_slice = &text[i + 1..p];
                    let self_closing = text[q - 1] == 47;
                    if !self_closing && !is_void_tag(tag_slice) {
                        tag_stack.push((i + 1, p));
                    }
                    i = q + 1;
                    continue;
                }
            }
        }

        let stack_safe = match tag_stack.len() {
            0 => true,
            1 => {
                let (ts, te) = tag_stack[0];
                is_safe_block_wrapper(&text[ts..te])
            }
            2 => {
                let (ts0, te0) = tag_stack[0];
                let (ts1, te1) = tag_stack[1];
                is_outer_prose_tag(&text[ts0..te0]) && is_inner_prose_tag(&text[ts1..te1])
            }
            _ => false,
        };

        if stack_safe && fence_char == 0 {
            let mut sep_len = 0usize;
            if ch == 10 && i + 1 < len && text[i + 1] == 10 {
                sep_len = 2;
                while i + sep_len < len && text[i + sep_len] == 10 {
                    sep_len += 1;
                }
            } else if ch == 13 && starts_with_ascii(text, i, b"\r\n\r\n") {
                sep_len = 4;
                while i + sep_len + 1 < len && text[i + sep_len] == 13 && text[i + sep_len + 1] == 10 {
                    sep_len += 2;
                }
            }
            if sep_len > 0 && has_non_whitespace(&text[block_start..i]) && i + sep_len < len {
                if count >= out.len() {
                    return None;
                }
                out[count] = BlockSpan {
                    start: block_start as u32,
                    end: i as u32,
                    sep_len: sep_len as u32,
                };
                count += 1;
                block_start = i + sep_len;
                i = block_start;
                at_line_start = true;
                continue;
            }
        }

        if ch == 10 {
            at_line_start = true;
        }
        i += 1;
    }

    Some(count)
}

pub fn scan_unclosed_heavy_html(text: &[u16]) -> Option<HeavyHold> {
    let len = text.len();
    if len == 0 {
        return None;
    }

    let mut fence_char: u16 = 0;
    let mut fence_len: usize = 0;
    let mut at_line_start = true;
    let mut open_stack: Vec<HeavyHold> = Vec::new();
    let mut i = 0usize;

    while i < len {
        if at_line_start {
            let mut p = i;
            let mut spaces = 0usize;
            while p < len && text[p] == 32 && spaces < 3 {
                p += 1;
                spaces += 1;
            }
            let fc = if p < len { text[p] } else { 0 };
            if fc == 96 || fc == 126 {
                let mut run = 0usize;
                while p + run < len && text[p + run] == fc {
                    run += 1;
                }
                if run >= 3 {
                    let line_end = find_u16(text, p + run, 10);
                    let eol = line_end.unwrap_or(len);
                    if fence_char == 0 {
                        let has_bt = fc == 96 && find_u16(&text[p + run..eol], 0, 96).is_some();
                        if !has_bt {
                            fence_char = fc;
                            fence_len = run;
                            i = line_end.map(|x| x + 1).unwrap_or(len);
                            at_line_start = true;
                            continue;
                        }
                    } else if fc == fence_char && run >= fence_len {
                        let mut q = p + run;
                        while q < len && (text[q] == 32 || text[q] == 9) {
                            q += 1;
                        }
                        if q >= len || text[q] == 10 || text[q] == 13 {
                            fence_char = 0;
                            fence_len = 0;
                            i = line_end.map(|x| x + 1).unwrap_or(len);
                            at_line_start = true;
                            continue;
                        }
                    }
                }
            }
            at_line_start = false;
        }

        let ch = text[i];
        if fence_char != 0 {
            if ch == 10 {
                at_line_start = true;
            }
            i += 1;
            continue;
        }

        if ch == 96 {
            let mut run = 1usize;
            while i + run < len && text[i + run] == 96 {
                run += 1;
            }
            if let Some(close_idx) = find_run_u16(text, i + run, 96, run) {
                let nl = find_u16(text, i + run, 10);
                if nl.is_none() || close_idx < nl.unwrap() {
                    i = close_idx + run;
                    continue;
                }
            }
            i += run;
            continue;
        }

        if ch == 60 {
            if starts_with_ascii(text, i, b"<!--") {
                if let Some(end_c) = find_comment_end(text, i + 4) {
                    i = end_c + 3;
                    continue;
                } else {
                    return Some(if !open_stack.is_empty() {
                        open_stack[0]
                    } else {
                        HeavyHold { index: i as u32, tag_code: TAG_COMMENT }
                    });
                }
            }
            let next_ch = if i + 1 < len { text[i + 1] } else { 0 };
            if next_ch == 33 {
                if starts_with_ascii_ci(text, i, b"<!doctype") {
                    if let Some(close_gt) = find_u16(text, i + 9, 62) {
                        if !contains_ascii_ci(text, close_gt + 1, b"</html>") {
                            return Some(if !open_stack.is_empty() {
                                open_stack[0]
                            } else {
                                HeavyHold { index: i as u32, tag_code: TAG_HTML }
                            });
                        }
                        i = close_gt + 1;
                        continue;
                    } else {
                        return Some(if !open_stack.is_empty() {
                            open_stack[0]
                        } else {
                            HeavyHold { index: i as u32, tag_code: TAG_DOCTYPE }
                        });
                    }
                }
            } else if next_ch == 47 {
                let mut p = i + 2;
                if p < len && is_tag_name_start(text[p]) {
                    let name_start = p;
                    while p < len && is_tag_name_char(text[p]) {
                        p += 1;
                    }
                    if let Some(close_gt) = find_u16(text, p, 62) {
                        if let Some(code) = heavy_tag_code(&text[name_start..p]) {
                            for s in (0..open_stack.len()).rev() {
                                if open_stack[s].tag_code == code {
                                    open_stack.truncate(s);
                                    break;
                                }
                            }
                        }
                        i = close_gt + 1;
                        continue;
                    }
                }
            } else if is_tag_name_start(next_ch) {
                let mut p = i + 1;
                while p < len && is_tag_name_char(text[p]) {
                    p += 1;
                }
                let after = if p < len { text[p] } else { 0 };
                if let Some(code) = heavy_tag_code(&text[i + 1..p]) {
                    if matches!(after, 0 | 62 | 32 | 9 | 10 | 13 | 47) {
                        let mut q = p;
                        let mut in_quote: u16 = 0;
                        while q < len {
                            let qc = text[q];
                            if in_quote != 0 {
                                if qc == in_quote {
                                    in_quote = 0;
                                }
                            } else if qc == 34 || qc == 39 {
                                in_quote = qc;
                            } else if qc == 62 {
                                break;
                            }
                            q += 1;
                        }
                        if q >= len {
                            return Some(if !open_stack.is_empty() {
                                open_stack[0]
                            } else {
                                HeavyHold { index: i as u32, tag_code: code }
                            });
                        }
                        let self_closing = text[q - 1] == 47;
                        if !self_closing {
                            open_stack.push(HeavyHold { index: i as u32, tag_code: code });
                        }
                        i = q + 1;
                        continue;
                    }
                }
            }
        }

        if ch == 10 {
            at_line_start = true;
        }
        i += 1;
    }

    open_stack.first().copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u16s(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn splits_prose_and_nested_wrapper() {
        let t = u16s("<content><div>Hello\n\nWorld</div>\n\nNext</content>");
        let mut out = vec![BlockSpan { start: 0, end: 0, sep_len: 0 }; 16];
        let n = scan_stream_blocks(&t, &mut out).unwrap();
        assert_eq!(n, 2);
        assert_eq!(String::from_utf16(&t[out[0].start as usize..out[0].end as usize]).unwrap(), "<content><div>Hello");
    }

    #[test]
    fn detects_unclosed_style_and_clears_when_closed() {
        let open = u16s("Chữ trước\n<style>.a { color: red;");
        assert_eq!(scan_unclosed_heavy_html(&open), Some(HeavyHold { index: 10, tag_code: TAG_STYLE }));
        let closed = u16s("Chữ trước\n<style>.a { color: red; }</style>\nXong");
        assert_eq!(scan_unclosed_heavy_html(&closed), None);
    }
}
