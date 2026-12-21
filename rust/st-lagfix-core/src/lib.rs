#![allow(static_mut_refs)]

mod aho_corasick;
mod hash;
mod html_scanner;
mod vn_fold;

use aho_corasick::AcSlot;
use hash::Xxh3Stream;
use html_scanner::BlockSpan;

pub const ABI_VERSION: u32 = 1;
pub const IO_BUF_CAP: usize = 262_144;
pub const AUX_BUF_CAP: usize = 65_536;

static mut IO_BUF: [u8; IO_BUF_CAP] = [0u8; IO_BUF_CAP];
static mut AUX_BUF: [u8; AUX_BUF_CAP] = [0u8; AUX_BUF_CAP];
static mut HASH_STATE: Xxh3Stream = Xxh3Stream::new();
static mut AC_SLOTS: [AcSlot; 4] = [AcSlot::new(), AcSlot::new(), AcSlot::new(), AcSlot::new()];

#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn io_buf_ptr() -> *mut u8 {
    unsafe { IO_BUF.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn io_buf_cap() -> u32 {
    IO_BUF_CAP as u32
}

#[no_mangle]
pub extern "C" fn aux_buf_ptr() -> *mut u8 {
    unsafe { AUX_BUF.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aux_buf_cap() -> u32 {
    AUX_BUF_CAP as u32
}

#[no_mangle]
pub extern "C" fn xxh3_reset(seed_lo: u32, seed_hi: u32) {
    let seed = (seed_lo as u64) | ((seed_hi as u64) << 32);
    unsafe {
        HASH_STATE.reset(seed);
    }
}

#[no_mangle]
pub extern "C" fn xxh3_update(byte_len: u32) -> u32 {
    let len = byte_len as usize;
    if len > IO_BUF_CAP {
        return 0;
    }
    unsafe {
        HASH_STATE.update(&IO_BUF[..len]);
    }
    1
}

#[no_mangle]
pub extern "C" fn xxh3_digest_to_aux() -> u32 {
    unsafe {
        let (lo, hi) = HASH_STATE.digest();
        AUX_BUF[0..8].copy_from_slice(&hi.to_be_bytes());
        AUX_BUF[8..16].copy_from_slice(&lo.to_be_bytes());
    }
    16
}

#[inline]
fn io_u16_slice(u16_len: u32) -> Option<&'static [u16]> {
    let n = u16_len as usize;
    if n * 2 > IO_BUF_CAP {
        return None;
    }
    unsafe {
        Some(core::slice::from_raw_parts(IO_BUF.as_ptr() as *const u16, n))
    }
}

#[no_mangle]
pub extern "C" fn ac_reset(slot: u32, entry_count: u32) -> u32 {
    if slot >= 4 {
        return 0;
    }
    unsafe {
        AC_SLOTS[slot as usize].reset(entry_count as usize);
    }
    1
}

#[no_mangle]
pub extern "C" fn ac_add_pattern(slot: u32, pat_u16_len: u32, slot_code: u32, is_whole_word: u32) -> u32 {
    if slot >= 4 {
        return 0;
    }
    let Some(pat) = io_u16_slice(pat_u16_len) else {
        return 0;
    };
    unsafe {
        AC_SLOTS[slot as usize].add_pattern(pat, slot_code, is_whole_word != 0);
    }
    1
}

#[no_mangle]
pub extern "C" fn ac_build(slot: u32) -> u32 {
    if slot >= 4 {
        return 0;
    }
    unsafe {
        AC_SLOTS[slot as usize].build();
    }
    1
}

#[no_mangle]
pub extern "C" fn ac_scan_begin(slot: u32) -> u32 {
    if slot >= 4 {
        return 0;
    }
    unsafe {
        AC_SLOTS[slot as usize].scan_begin();
    }
    1
}

#[no_mangle]
pub extern "C" fn ac_scan_chunk(slot: u32, u16_len: u32, _is_first: u32, is_last: u32) -> u32 {
    if slot >= 4 {
        return 0;
    }
    let Some(chunk) = io_u16_slice(u16_len) else {
        return 0;
    };
    unsafe {
        AC_SLOTS[slot as usize].scan_chunk(chunk, is_last != 0);
    }
    1
}

#[no_mangle]
pub extern "C" fn ac_read_hits(slot: u32, offset: u32) -> u32 {
    if slot >= 4 {
        return 0;
    }
    unsafe {
        let out_u32 = core::slice::from_raw_parts_mut(
            AUX_BUF.as_mut_ptr() as *mut u32,
            AUX_BUF_CAP / 4,
        );
        AC_SLOTS[slot as usize].read_hits(offset as usize, out_u32) as u32
    }
}

#[no_mangle]
pub extern "C" fn scan_stream_blocks(u16_len: u32) -> i32 {
    let Some(text) = io_u16_slice(u16_len) else {
        return -1;
    };
    let max_blocks = AUX_BUF_CAP / 12;
    let mut blocks = vec![BlockSpan { start: 0, end: 0, sep_len: 0 }; max_blocks.min(5461)];
    let Some(n) = html_scanner::scan_stream_blocks(text, &mut blocks) else {
        return -1;
    };
    unsafe {
        let out_u32 = core::slice::from_raw_parts_mut(
            AUX_BUF.as_mut_ptr() as *mut u32,
            AUX_BUF_CAP / 4,
        );
        for i in 0..n {
            let b = blocks[i];
            let base = i * 3;
            out_u32[base] = b.start;
            out_u32[base + 1] = b.end;
            out_u32[base + 2] = b.sep_len;
        }
    }
    n as i32
}

#[no_mangle]
pub extern "C" fn scan_unclosed_heavy_html(u16_len: u32) -> i32 {
    let Some(text) = io_u16_slice(u16_len) else {
        return -1;
    };
    match html_scanner::scan_unclosed_heavy_html(text) {
        None => -1,
        Some(hold) => {
            unsafe {
                AUX_BUF[0..4].copy_from_slice(&hold.tag_code.to_le_bytes());
            }
            hold.index as i32
        }
    }
}

#[no_mangle]
pub extern "C" fn fold_vietnamese_u16(u16_len: u32) -> i32 {
    let Some(input) = io_u16_slice(u16_len) else {
        return -1;
    };
    let out_cap = AUX_BUF_CAP / 2;
    if input.len() > out_cap {
        return -1;
    }
    unsafe {
        let out = core::slice::from_raw_parts_mut(AUX_BUF.as_mut_ptr() as *mut u16, out_cap);
        match vn_fold::fold_vietnamese(input, out) {
            Some(n) => n as i32,
            None => -1,
        }
    }
}
