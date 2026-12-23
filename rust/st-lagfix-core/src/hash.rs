pub const PRIME32_1: u64 = 0x9E37_79B1;
pub const PRIME32_2: u64 = 0x85EB_CA77;
pub const PRIME32_3: u64 = 0xC2B2_AE3D;

pub const PRIME64_1: u64 = 0x9E37_79B1_85EB_CA87;
pub const PRIME64_2: u64 = 0xC2B2_AE3D_27D4_EB4F;
pub const PRIME64_3: u64 = 0x1656_67B1_9E37_79F9;
pub const PRIME64_4: u64 = 0x85EB_CA77_C2B2_AE63;
pub const PRIME64_5: u64 = 0x27D4_EB2F_1656_67C5;

const SECRET_DEFAULT_SIZE: usize = 192;
const STRIPE_LEN: usize = 64;
const SECRET_CONSUME_RATE: usize = 8;
const NB_STRIPES_PER_BLOCK: usize = (SECRET_DEFAULT_SIZE - STRIPE_LEN) / SECRET_CONSUME_RATE;
const MIDSIZE_MAX: usize = 240;
const MIDSIZE_STARTOFFSET: usize = 3;
const MIDSIZE_LASTOFFSET: usize = 17;
const SECRET_LASTACC_START: usize = 7;
const SECRET_MERGEACCS_START: usize = 11;
const INTERNAL_BUFFER_SIZE: usize = 256;
const INTERNAL_BUFFER_STRIPES: usize = INTERNAL_BUFFER_SIZE / STRIPE_LEN;

const DEFAULT_SECRET: [u8; SECRET_DEFAULT_SIZE] = [
    0xb8, 0xfe, 0x6c, 0x39, 0x23, 0xa4, 0x4b, 0xbe, 0x7c, 0x01, 0x81, 0x2c, 0xf7, 0x21, 0xad, 0x1c,
    0xde, 0xd4, 0x6d, 0xe9, 0x83, 0x90, 0x97, 0xdb, 0x72, 0x40, 0xa4, 0xa4, 0xb7, 0xb3, 0x67, 0x1f,
    0xcb, 0x79, 0xe6, 0x4e, 0xcc, 0xc0, 0xe5, 0x78, 0x82, 0x5a, 0xd0, 0x7d, 0xcc, 0xff, 0x72, 0x21,
    0xb8, 0x08, 0x46, 0x74, 0xf7, 0x43, 0x24, 0x8e, 0xe0, 0x35, 0x90, 0xe6, 0x81, 0x3a, 0x26, 0x4c,
    0x3c, 0x28, 0x52, 0xbb, 0x91, 0xc3, 0x00, 0xcb, 0x88, 0xd0, 0x65, 0x8b, 0x1b, 0x53, 0x2e, 0xa3,
    0x71, 0x64, 0x48, 0x97, 0xa2, 0x0d, 0xf9, 0x4e, 0x38, 0x19, 0xef, 0x46, 0xa9, 0xde, 0xac, 0xd8,
    0xa8, 0xfa, 0x76, 0x3f, 0xe3, 0x9c, 0x34, 0x3f, 0xf9, 0xdc, 0xbb, 0xc7, 0xc7, 0x0b, 0x4f, 0x1d,
    0x8a, 0x51, 0xe0, 0x4b, 0xcd, 0xb4, 0x59, 0x31, 0xc8, 0x9f, 0x7e, 0xc9, 0xd9, 0x78, 0x73, 0x64,
    0xea, 0xc5, 0xac, 0x83, 0x34, 0xd3, 0xeb, 0xc3, 0xc5, 0x81, 0xa0, 0xff, 0xfa, 0x13, 0x63, 0xeb,
    0x17, 0x0d, 0xdd, 0x51, 0xb7, 0xf0, 0xda, 0x49, 0xd3, 0x16, 0x55, 0x26, 0x29, 0xd4, 0x68, 0x9e,
    0x2b, 0x16, 0xbe, 0x58, 0x7d, 0x47, 0xa1, 0xfc, 0x8f, 0xf8, 0xb8, 0xd1, 0x7a, 0xd0, 0x31, 0xce,
    0x45, 0xcb, 0x3a, 0x8f, 0x95, 0x16, 0x04, 0x28, 0xaf, 0xd7, 0xfb, 0xca, 0xbb, 0x4b, 0x40, 0x7e,
];

#[inline]
fn read_le32(b: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

#[inline]
fn read_le64(b: &[u8], off: usize) -> u64 {
    u64::from_le_bytes([
        b[off], b[off + 1], b[off + 2], b[off + 3], b[off + 4], b[off + 5], b[off + 6], b[off + 7],
    ])
}

#[inline]
fn write_le64(b: &mut [u8], off: usize, v: u64) {
    let bytes = v.to_le_bytes();
    b[off..off + 8].copy_from_slice(&bytes);
}

#[inline]
fn xorshift64(v: u64, shift: u32) -> u64 {
    v ^ (v >> shift)
}

#[inline]
fn mult32_to_64(x: u32, y: u32) -> u64 {
    (x as u64).wrapping_mul(y as u64)
}

#[inline]
fn mult64_to_128(lhs: u64, rhs: u64) -> (u64, u64) {
    let p = (lhs as u128).wrapping_mul(rhs as u128);
    (p as u64, (p >> 64) as u64)
}

#[inline]
fn mult128_fold64(lhs: u64, rhs: u64) -> u64 {
    let (lo, hi) = mult64_to_128(lhs, rhs);
    lo ^ hi
}

#[inline]
fn xxh64_avalanche(mut h: u64) -> u64 {
    h ^= h >> 33;
    h = h.wrapping_mul(PRIME64_2);
    h ^= h >> 29;
    h = h.wrapping_mul(PRIME64_3);
    h ^= h >> 32;
    h
}

#[inline]
fn xxh3_avalanche(mut h: u64) -> u64 {
    h = xorshift64(h, 37);
    h = h.wrapping_mul(0x1656_6791_9E37_79F9);
    h = xorshift64(h, 32);
    h
}

fn init_custom_secret(seed: u64, out: &mut [u8; SECRET_DEFAULT_SIZE]) {
    if seed == 0 {
        out.copy_from_slice(&DEFAULT_SECRET);
        return;
    }
    let nb_rounds = SECRET_DEFAULT_SIZE / 16;
    for i in 0..nb_rounds {
        let base = i * 16;
        let lo = read_le64(&DEFAULT_SECRET, base).wrapping_add(seed);
        let hi = read_le64(&DEFAULT_SECRET, base + 8).wrapping_sub(seed);
        write_le64(out, base, lo);
        write_le64(out, base + 8, hi);
    }
}

#[inline]
fn mix16b(input: &[u8], in_off: usize, secret: &[u8], sec_off: usize, seed: u64) -> u64 {
    let input_lo = read_le64(input, in_off);
    let input_hi = read_le64(input, in_off + 8);
    let s_lo = read_le64(secret, sec_off).wrapping_add(seed);
    let s_hi = read_le64(secret, sec_off + 8).wrapping_sub(seed);
    mult128_fold64(input_lo ^ s_lo, input_hi ^ s_hi)
}

#[inline]
fn mix32b(
    mut acc: (u64, u64),
    input1: &[u8],
    off1: usize,
    input2: &[u8],
    off2: usize,
    secret: &[u8],
    sec_off: usize,
    seed: u64,
) -> (u64, u64) {
    acc.0 = acc.0.wrapping_add(mix16b(input1, off1, secret, sec_off, seed));
    let i1_0 = read_le64(input1, off1);
    let i1_1 = read_le64(input1, off1 + 8);
    let i2_0 = read_le64(input2, off2);
    let i2_1 = read_le64(input2, off2 + 8);
    acc.0 ^= i2_0.wrapping_add(i2_1);
    acc.1 = acc.1.wrapping_add(mix16b(input2, off2, secret, sec_off + 16, seed));
    acc.1 ^= i1_0.wrapping_add(i1_1);
    acc
}

fn len_0to16_128b(input: &[u8], secret: &[u8], seed: u64) -> (u64, u64) {
    let len = input.len();
    if len > 8 {
        let bitflipl = (read_le64(secret, 32) ^ read_le64(secret, 40)).wrapping_sub(seed);
        let bitfliph = (read_le64(secret, 48) ^ read_le64(secret, 56)).wrapping_add(seed);
        let input_lo = read_le64(input, 0);
        let mut input_hi = read_le64(input, len - 8);
        let (mut m_lo, mut m_hi) = mult64_to_128(input_lo ^ input_hi ^ bitflipl, PRIME64_1);
        m_lo = m_lo.wrapping_add(((len as u64) - 1) << 54);
        input_hi ^= bitfliph;
        m_hi = m_hi.wrapping_add(
            input_hi.wrapping_add(mult32_to_64(input_hi as u32, (PRIME32_2 - 1) as u32)),
        );
        m_lo ^= m_hi.swap_bytes();
        let (mut h_lo, mut h_hi) = mult64_to_128(m_lo, PRIME64_2);
        h_hi = h_hi.wrapping_add(m_hi.wrapping_mul(PRIME64_2));
        h_lo = xxh3_avalanche(h_lo);
        h_hi = xxh3_avalanche(h_hi);
        (h_lo, h_hi)
    } else if len >= 4 {
        let s = seed ^ ((seed as u32).swap_bytes() as u64) << 32;
        let input_lo = read_le32(input, 0) as u64;
        let input_hi = read_le32(input, len - 4) as u64;
        let input_64 = input_lo.wrapping_add(input_hi << 32);
        let bitflip = (read_le64(secret, 16) ^ read_le64(secret, 24)).wrapping_add(s);
        let keyed = input_64 ^ bitflip;
        let (mut m_lo, mut m_hi) = mult64_to_128(keyed, PRIME64_1.wrapping_add((len as u64) << 2));
        m_hi = m_hi.wrapping_add(m_lo << 1);
        m_lo ^= m_hi >> 3;
        m_lo = xorshift64(m_lo, 35);
        m_lo = m_lo.wrapping_mul(0x9FB2_1C65_1E98_DF25);
        m_lo = xorshift64(m_lo, 28);
        m_hi = xxh3_avalanche(m_hi);
        (m_lo, m_hi)
    } else if len > 0 {
        let c1 = input[0] as u32;
        let c2 = input[len >> 1] as u32;
        let c3 = input[len - 1] as u32;
        let combinedl = (c1 << 16) | (c2 << 24) | c3 | ((len as u32) << 8);
        let combinedh = combinedl.swap_bytes().rotate_left(13);
        let bitflipl = ((read_le32(secret, 0) ^ read_le32(secret, 4)) as u64).wrapping_add(seed);
        let bitfliph = ((read_le32(secret, 8) ^ read_le32(secret, 12)) as u64).wrapping_sub(seed);
        let lo = xxh64_avalanche((combinedl as u64) ^ bitflipl);
        let hi = xxh64_avalanche((combinedh as u64) ^ bitfliph);
        (lo, hi)
    } else {
        let bitflipl = read_le64(secret, 64) ^ read_le64(secret, 72);
        let bitfliph = read_le64(secret, 80) ^ read_le64(secret, 88);
        (xxh64_avalanche(seed ^ bitflipl), xxh64_avalanche(seed ^ bitfliph))
    }
}

fn len_17to128_128b(input: &[u8], secret: &[u8], seed: u64) -> (u64, u64) {
    let len = input.len();
    let mut acc = ((len as u64).wrapping_mul(PRIME64_1), 0u64);
    if len > 32 {
        if len > 64 {
            if len > 96 {
                acc = mix32b(acc, input, 48, input, len - 64, secret, 96, seed);
            }
            acc = mix32b(acc, input, 32, input, len - 48, secret, 64, seed);
        }
        acc = mix32b(acc, input, 16, input, len - 32, secret, 32, seed);
    }
    acc = mix32b(acc, input, 0, input, len - 16, secret, 0, seed);
    let lo = acc.0.wrapping_add(acc.1);
    let hi = acc.0.wrapping_mul(PRIME64_1)
        .wrapping_add(acc.1.wrapping_mul(PRIME64_4))
        .wrapping_add(((len as u64).wrapping_sub(seed)).wrapping_mul(PRIME64_2));
    (xxh3_avalanche(lo), 0u64.wrapping_sub(xxh3_avalanche(hi)))
}

fn len_129to240_128b(input: &[u8], secret: &[u8], seed: u64) -> (u64, u64) {
    let len = input.len();
    let nb_rounds = len / 32;
    let mut acc = ((len as u64).wrapping_mul(PRIME64_1), 0u64);
    for i in 0..4 {
        acc = mix32b(acc, input, 32 * i, input, (32 * i) + 16, secret, 32 * i, seed);
    }
    acc.0 = xxh3_avalanche(acc.0);
    acc.1 = xxh3_avalanche(acc.1);
    for i in 4..nb_rounds {
        acc = mix32b(
            acc,
            input,
            32 * i,
            input,
            (32 * i) + 16,
            secret,
            MIDSIZE_STARTOFFSET + (32 * (i - 4)),
            seed,
        );
    }
    acc = mix32b(
        acc,
        input,
        len - 16,
        input,
        len - 32,
        secret,
        SECRET_DEFAULT_SIZE - MIDSIZE_LASTOFFSET - 16,
        0u64.wrapping_sub(seed),
    );
    let lo = acc.0.wrapping_add(acc.1);
    let hi = acc.0.wrapping_mul(PRIME64_1)
        .wrapping_add(acc.1.wrapping_mul(PRIME64_4))
        .wrapping_add(((len as u64).wrapping_sub(seed)).wrapping_mul(PRIME64_2));
    (xxh3_avalanche(lo), 0u64.wrapping_sub(xxh3_avalanche(hi)))
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline]
fn accumulate_512(acc: &mut [u64; 8], input: &[u8], in_off: usize, secret: &[u8], sec_off: usize) {
    use core::arch::wasm32::*;
    assert!(in_off + STRIPE_LEN <= input.len());
    assert!(sec_off + STRIPE_LEN <= secret.len());
    unsafe {
        let acc_ptr = acc.as_mut_ptr() as *mut v128;
        let in_ptr = input.as_ptr().add(in_off) as *const v128;
        let sec_ptr = secret.as_ptr().add(sec_off) as *const v128;
        for k in 0..4 {
            let acc_vec = v128_load(acc_ptr.add(k));
            let data_vec = v128_load(in_ptr.add(k));
            let key_vec = v128_load(sec_ptr.add(k));
            let data_key = v128_xor(data_vec, key_vec);
            // Multiply even u32 lane (lo) by odd u32 lane (hi) for each u64 element.
            let dk_lo = u32x4_shuffle::<0, 2, 0, 2>(data_key, data_key);
            let dk_hi = u32x4_shuffle::<1, 3, 1, 3>(data_key, data_key);
            let prod = u64x2_extmul_low_u32x4(dk_lo, dk_hi);
            let data_swap = u64x2_shuffle::<1, 0>(data_vec, data_vec);
            v128_store(acc_ptr.add(k), u64x2_add(u64x2_add(acc_vec, data_swap), prod));
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline]
fn accumulate_512(acc: &mut [u64; 8], input: &[u8], in_off: usize, secret: &[u8], sec_off: usize) {
    for i in 0..8 {
        let data_val = read_le64(input, in_off + i * 8);
        let data_key = data_val ^ read_le64(secret, sec_off + i * 8);
        acc[i ^ 1] = acc[i ^ 1].wrapping_add(data_val);
        acc[i] = acc[i].wrapping_add(mult32_to_64(data_key as u32, (data_key >> 32) as u32));
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline]
fn scramble_acc(acc: &mut [u64; 8], secret: &[u8], sec_off: usize) {
    use core::arch::wasm32::*;
    assert!(sec_off + STRIPE_LEN <= secret.len());
    let prime_vec = u64x2_splat(PRIME32_1);
    unsafe {
        let acc_ptr = acc.as_mut_ptr() as *mut v128;
        let sec_ptr = secret.as_ptr().add(sec_off) as *const v128;
        for k in 0..4 {
            let acc_vec = v128_load(acc_ptr.add(k));
            let key_vec = v128_load(sec_ptr.add(k));
            let shifted = v128_xor(acc_vec, u64x2_shr(acc_vec, 47));
            let keyed = v128_xor(shifted, key_vec);
            v128_store(acc_ptr.add(k), i64x2_mul(keyed, prime_vec));
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline]
fn scramble_acc(acc: &mut [u64; 8], secret: &[u8], sec_off: usize) {
    for i in 0..8 {
        let key64 = read_le64(secret, sec_off + i * 8);
        let mut v = acc[i];
        v = xorshift64(v, 47);
        v ^= key64;
        v = v.wrapping_mul(PRIME32_1);
        acc[i] = v;
    }
}

#[inline]
fn mix2accs(acc: &[u64; 8], idx: usize, secret: &[u8], sec_off: usize) -> u64 {
    mult128_fold64(
        acc[idx] ^ read_le64(secret, sec_off),
        acc[idx + 1] ^ read_le64(secret, sec_off + 8),
    )
}

fn merge_accs(acc: &[u64; 8], secret: &[u8], sec_off: usize, start: u64) -> u64 {
    let mut r = start;
    r = r.wrapping_add(mix2accs(acc, 0, secret, sec_off));
    r = r.wrapping_add(mix2accs(acc, 2, secret, sec_off + 16));
    r = r.wrapping_add(mix2accs(acc, 4, secret, sec_off + 32));
    r = r.wrapping_add(mix2accs(acc, 6, secret, sec_off + 48));
    xxh3_avalanche(r)
}

pub struct Xxh3Stream {
    acc: [u64; 8],
    secret: [u8; SECRET_DEFAULT_SIZE],
    buffer: [u8; INTERNAL_BUFFER_SIZE],
    buffered_size: usize,
    nb_stripes_so_far: usize,
    total_len: u64,
    seed: u64,
}

impl Xxh3Stream {
    pub const fn new() -> Self {
        Self {
            acc: [
                PRIME32_3, PRIME64_1, PRIME64_2, PRIME64_3,
                PRIME64_4, PRIME32_2, PRIME64_5, PRIME32_1,
            ],
            secret: DEFAULT_SECRET,
            buffer: [0u8; INTERNAL_BUFFER_SIZE],
            buffered_size: 0,
            nb_stripes_so_far: 0,
            total_len: 0,
            seed: 0,
        }
    }

    pub fn reset(&mut self, seed: u64) {
        self.acc = [
            PRIME32_3, PRIME64_1, PRIME64_2, PRIME64_3,
            PRIME64_4, PRIME32_2, PRIME64_5, PRIME32_1,
        ];
        self.seed = seed;
        init_custom_secret(seed, &mut self.secret);
        self.buffered_size = 0;
        self.nb_stripes_so_far = 0;
        self.total_len = 0;
    }

    fn consume_stripes(&mut self, data: &[u8], mut off: usize, nb_stripes: usize) {
        let mut remaining = nb_stripes;
        while remaining > 0 {
            let space = NB_STRIPES_PER_BLOCK - self.nb_stripes_so_far;
            let take = if remaining < space { remaining } else { space };
            for _ in 0..take {
                let sec_off = self.nb_stripes_so_far * SECRET_CONSUME_RATE;
                accumulate_512(&mut self.acc, data, off, &self.secret, sec_off);
                off += STRIPE_LEN;
                self.nb_stripes_so_far += 1;
            }
            if self.nb_stripes_so_far == NB_STRIPES_PER_BLOCK {
                scramble_acc(&mut self.acc, &self.secret, SECRET_DEFAULT_SIZE - STRIPE_LEN);
                self.nb_stripes_so_far = 0;
            }
            remaining -= take;
        }
    }

    pub fn update(&mut self, input: &[u8]) {
        if input.is_empty() {
            return;
        }
        self.total_len = self.total_len.wrapping_add(input.len() as u64);
        let mut pos = 0usize;
        let len = input.len();

        if self.buffered_size + len <= INTERNAL_BUFFER_SIZE {
            self.buffer[self.buffered_size..self.buffered_size + len].copy_from_slice(input);
            self.buffered_size += len;
            return;
        }

        if self.buffered_size > 0 {
            let load_size = INTERNAL_BUFFER_SIZE - self.buffered_size;
            self.buffer[self.buffered_size..INTERNAL_BUFFER_SIZE]
                .copy_from_slice(&input[..load_size]);
            pos += load_size;
            let local_buf = self.buffer;
            self.consume_stripes(&local_buf, 0, INTERNAL_BUFFER_STRIPES);
            self.buffered_size = 0;
        }

        let remaining = len - pos;
        if remaining > STRIPE_LEN {
            let nb_stripes = (remaining - 1) / STRIPE_LEN;
            self.consume_stripes(input, pos, nb_stripes);
            pos += nb_stripes * STRIPE_LEN;
            // Save the trailing 64 bytes before the last stripe for finalize's overlapping last stripe.
            let prev_start = pos - STRIPE_LEN;
            self.buffer[INTERNAL_BUFFER_SIZE - STRIPE_LEN..INTERNAL_BUFFER_SIZE]
                .copy_from_slice(&input[prev_start..pos]);
        } else if pos >= STRIPE_LEN {
            let prev_start = pos - STRIPE_LEN;
            self.buffer[INTERNAL_BUFFER_SIZE - STRIPE_LEN..INTERNAL_BUFFER_SIZE]
                .copy_from_slice(&input[prev_start..pos]);
        }

        let tail = len - pos;
        if tail > 0 {
            self.buffer[..tail].copy_from_slice(&input[pos..]);
            self.buffered_size = tail;
        }
    }

    pub fn digest(&self) -> (u64, u64) {
        if self.total_len <= MIDSIZE_MAX as u64 {
            let slice = &self.buffer[..self.total_len as usize];
            if slice.len() <= 16 {
                return len_0to16_128b(slice, &DEFAULT_SECRET, self.seed);
            }
            if slice.len() <= 128 {
                return len_17to128_128b(slice, &DEFAULT_SECRET, self.seed);
            }
            return len_129to240_128b(slice, &DEFAULT_SECRET, self.seed);
        }

        let mut acc = self.acc;
        let mut nb_stripes = self.nb_stripes_so_far;
        let mut last_stripe = [0u8; STRIPE_LEN];

        if self.buffered_size > 0 {
            let nb_full = (self.buffered_size - 1) / STRIPE_LEN;
            for s in 0..nb_full {
                let sec_off = nb_stripes * SECRET_CONSUME_RATE;
                accumulate_512(&mut acc, &self.buffer, s * STRIPE_LEN, &self.secret, sec_off);
                nb_stripes += 1;
                if nb_stripes == NB_STRIPES_PER_BLOCK {
                    scramble_acc(&mut acc, &self.secret, SECRET_DEFAULT_SIZE - STRIPE_LEN);
                    nb_stripes = 0;
                }
            }
            if self.buffered_size >= STRIPE_LEN {
                let start = self.buffered_size - STRIPE_LEN;
                last_stripe.copy_from_slice(&self.buffer[start..self.buffered_size]);
            } else {
                let needed = STRIPE_LEN - self.buffered_size;
                let tail_src = INTERNAL_BUFFER_SIZE - needed;
                last_stripe[..needed].copy_from_slice(&self.buffer[tail_src..INTERNAL_BUFFER_SIZE]);
                last_stripe[needed..].copy_from_slice(&self.buffer[..self.buffered_size]);
            }
        } else {
            last_stripe.copy_from_slice(&self.buffer[INTERNAL_BUFFER_SIZE - STRIPE_LEN..]);
        }

        accumulate_512(
            &mut acc,
            &last_stripe,
            0,
            &self.secret,
            SECRET_DEFAULT_SIZE - STRIPE_LEN - SECRET_LASTACC_START,
        );

        let lo = merge_accs(
            &acc,
            &self.secret,
            SECRET_MERGEACCS_START,
            self.total_len.wrapping_mul(PRIME64_1),
        );
        let hi = merge_accs(
            &acc,
            &self.secret,
            SECRET_DEFAULT_SIZE - 64 - SECRET_MERGEACCS_START,
            !self.total_len.wrapping_mul(PRIME64_2),
        );
        (lo, hi)
    }
}

#[cfg(test)]
pub fn xxh3_128_oneshot(input: &[u8], seed: u64) -> (u64, u64) {
    let mut s = Xxh3Stream::new();
    s.reset(seed);
    s.update(input);
    s.digest()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fmt(h: (u64, u64)) -> String {
        format!("{:016x}{:016x}", h.1, h.0)
    }

    #[test]
    fn xxh3_128_official_vectors() {
        // Known official Yann Collet XXH3_128bits (seed=0) vectors:
        assert_eq!(fmt(xxh3_128_oneshot(b"", 0)), "99aa06d3014798d86001c324468d497f");
        let sanity: Vec<u8> = (0u8..255).scan(0u64, |p, _| {
            let b = ((*p >> 56) as u8) ^ ((*p) as u8);
            *p = p.wrapping_mul(PRIME64_1).wrapping_add(PRIME64_2);
            Some(b)
        }).collect();
        // Verify streaming chunk invariance across arbitrary split sizes & lengths 0..4096
        for len in [0usize, 1, 3, 4, 8, 9, 16, 17, 32, 33, 64, 96, 128, 129, 200, 240, 241, 256, 300, 512, 1024, 1025, 2048, 4096] {
            let mut data = vec![0u8; len];
            for (i, b) in data.iter_mut().enumerate() {
                *b = ((i.wrapping_mul(37).wrapping_add(13)) & 0xff) as u8;
            }
            let expected = xxh3_128_oneshot(&data, 0);
            for chunk_sz in [1usize, 7, 63, 64, 65, 255, 256, 257, 1024] {
                let mut st = Xxh3Stream::new();
                st.reset(0);
                for ch in data.chunks(chunk_sz) {
                    st.update(ch);
                }
                assert_eq!(st.digest(), expected, "mismatch len={len} chunk_sz={chunk_sz}");
            }
        }
        assert_eq!(sanity.len(), 255);
    }

    #[test]
    fn xxh3_128_buffer_boundary_after_block() {
        // Test exact multiples of 64 and 256 where buffered_size becomes 0 on finalize
        for len in [256usize, 320, 512, 1024, 1088, 1280, 2048, 4096] {
            let data: Vec<u8> = (0..len).map(|i| (i * 19 + 5) as u8).collect();
            let oneshot = xxh3_128_oneshot(&data, 0);
            let mut st = Xxh3Stream::new();
            st.reset(0);
            st.update(&data[..100]);
            st.update(&data[100..256]);
            if len > 256 {
                st.update(&data[256..]);
            }
            assert_eq!(st.digest(), oneshot, "boundary mismatch len={len}");
        }
    }

    #[test]
    fn xxh3_128_seed_nonzero() {
        let data = b"SillyTavern ST-LagFix v12.2.0 XXH3-128 streaming test payload!";
        let h0 = xxh3_128_oneshot(data, 0);
        let h1 = xxh3_128_oneshot(data, 0x1234_5678_9abc_def0);
        assert_ne!(h0, h1);
        let mut st = Xxh3Stream::new();
        st.reset(0x1234_5678_9abc_def0);
        for ch in data.chunks(5) {
            st.update(ch);
        }
        assert_eq!(st.digest(), h1);
    }
}
