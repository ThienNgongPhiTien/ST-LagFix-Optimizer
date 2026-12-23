const ASCII_LUT: usize = 128;
pub const MAX_AC_NODES: usize = 65_536;
const SHRINK_NODE_CAP: usize = 4_096;
const SHRINK_VEC_CAP: usize = 4_096;
const SHRINK_VEC_TARGET: usize = 1_024;

#[inline]
fn is_ascii_word(ch: u16) -> bool {
    (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch == 95
}

struct Node {
    edges: Vec<(u16, u32)>,
    fail: u32,
    out_pat: i32,
    dict_fail: i32,
}

impl Node {
    fn new() -> Self {
        Self {
            edges: Vec::new(),
            fail: 0,
            out_pat: -1,
            dict_fail: -1,
        }
    }

    #[inline]
    fn find_child(&self, ch: u16) -> Option<u32> {
        self.edges
            .binary_search_by_key(&ch, |e| e.0)
            .ok()
            .map(|i| self.edges[i].1)
    }

    fn insert_child(&mut self, ch: u16, target: u32) {
        match self.edges.binary_search_by_key(&ch, |e| e.0) {
            Ok(i) => self.edges[i].1 = target,
            Err(i) => self.edges.insert(i, (ch, target)),
        }
    }
}

struct PendingWordCheck {
    pid: usize,
    is_boundary_before: bool,
}

pub struct AcSlot {
    root_ascii: [u32; ASCII_LUT],
    nodes: Vec<Node>,
    edge_offsets: Vec<u32>,
    edge_keys: Vec<u16>,
    edge_targets: Vec<u32>,
    fails: Vec<u32>,
    out_pats: Vec<i32>,
    dict_fails: Vec<i32>,
    pat_lens: Vec<u32>,
    sub_targets: Vec<Vec<u32>>,
    word_targets: Vec<Vec<u32>>,
    entry_count: usize,
    built: bool,
    state: u32,
    seen: Vec<u8>,
    pri_hit: Vec<u8>,
    pri_count: Vec<u32>,
    sec_count: Vec<u32>,
    // Track recent characters across chunk boundaries for exact whole-word checks.
    tail_chars: Vec<u16>,
    tail_base_pos: u64,
    chunk_global_pos: u64,
    pending_words: Vec<PendingWordCheck>,
}

impl AcSlot {
    pub const fn new() -> Self {
        Self {
            root_ascii: [0u32; ASCII_LUT],
            nodes: Vec::new(),
            edge_offsets: Vec::new(),
            edge_keys: Vec::new(),
            edge_targets: Vec::new(),
            fails: Vec::new(),
            out_pats: Vec::new(),
            dict_fails: Vec::new(),
            pat_lens: Vec::new(),
            sub_targets: Vec::new(),
            word_targets: Vec::new(),
            entry_count: 0,
            built: false,
            state: 0,
            seen: Vec::new(),
            pri_hit: Vec::new(),
            pri_count: Vec::new(),
            sec_count: Vec::new(),
            tail_chars: Vec::new(),
            tail_base_pos: 0,
            chunk_global_pos: 0,
            pending_words: Vec::new(),
        }
    }

    pub fn reset(&mut self, entry_count: usize) {
        self.root_ascii = [0u32; ASCII_LUT];
        self.nodes.clear();
        if self.nodes.capacity() > SHRINK_NODE_CAP {
            self.nodes.shrink_to(SHRINK_NODE_CAP);
        }
        self.nodes.push(Node::new());
        self.clear_csr();
        if self.edge_offsets.capacity() > SHRINK_NODE_CAP {
            self.edge_offsets.shrink_to(SHRINK_NODE_CAP);
        }
        if self.edge_keys.capacity() > SHRINK_NODE_CAP {
            self.edge_keys.shrink_to(SHRINK_NODE_CAP);
        }
        if self.edge_targets.capacity() > SHRINK_NODE_CAP {
            self.edge_targets.shrink_to(SHRINK_NODE_CAP);
        }
        if self.fails.capacity() > SHRINK_NODE_CAP {
            self.fails.shrink_to(SHRINK_NODE_CAP);
        }
        if self.out_pats.capacity() > SHRINK_NODE_CAP {
            self.out_pats.shrink_to(SHRINK_NODE_CAP);
        }
        if self.dict_fails.capacity() > SHRINK_NODE_CAP {
            self.dict_fails.shrink_to(SHRINK_NODE_CAP);
        }
        self.pat_lens.clear();
        if self.pat_lens.capacity() > SHRINK_VEC_CAP {
            self.pat_lens.shrink_to(SHRINK_VEC_TARGET);
        }
        self.sub_targets.clear();
        if self.sub_targets.capacity() > SHRINK_VEC_CAP {
            self.sub_targets.shrink_to(SHRINK_VEC_TARGET);
        }
        self.word_targets.clear();
        if self.word_targets.capacity() > SHRINK_VEC_CAP {
            self.word_targets.shrink_to(SHRINK_VEC_TARGET);
        }
        self.entry_count = entry_count;
        self.built = false;
        self.state = 0;
        self.seen.clear();
        if self.seen.capacity() > SHRINK_VEC_CAP {
            self.seen.shrink_to(SHRINK_VEC_TARGET);
        }
        self.pri_hit.clear();
        if self.pri_hit.capacity() > SHRINK_VEC_CAP {
            self.pri_hit.shrink_to(SHRINK_VEC_TARGET);
        }
        self.pri_count.clear();
        if self.pri_count.capacity() > SHRINK_VEC_CAP {
            self.pri_count.shrink_to(SHRINK_VEC_TARGET);
        }
        self.sec_count.clear();
        if self.sec_count.capacity() > SHRINK_VEC_CAP {
            self.sec_count.shrink_to(SHRINK_VEC_TARGET);
        }
        self.tail_chars.clear();
        self.pending_words.clear();
        self.tail_base_pos = 0;
        self.chunk_global_pos = 0;
    }

    fn clear_csr(&mut self) {
        self.edge_offsets.clear();
        self.edge_keys.clear();
        self.edge_targets.clear();
        self.fails.clear();
        self.out_pats.clear();
        self.dict_fails.clear();
    }

    fn restore_builder_edges(&mut self) {
        if self.edge_offsets.len() == self.nodes.len() + 1 {
            for u in 0..self.nodes.len() {
                let start = self.edge_offsets[u] as usize;
                let end = self.edge_offsets[u + 1] as usize;
                let mut edges = Vec::with_capacity(end - start);
                for i in start..end {
                    edges.push((self.edge_keys[i], self.edge_targets[i]));
                }
                self.nodes[u].edges = edges;
            }
        }
        self.clear_csr();
    }

    pub fn add_pattern(&mut self, pat: &[u16], slot_code: u32, is_whole_word: bool) -> bool {
        if pat.is_empty() {
            return false;
        }
        if self.nodes.is_empty() {
            self.nodes.push(Node::new());
        }
        if self.built {
            self.restore_builder_edges();
            self.built = false;
        }
        if self.nodes.len().saturating_add(pat.len()) > MAX_AC_NODES {
            return false;
        }
        let mut node: u32 = 0;
        for &ch in pat {
            let next = if node == 0 && (ch as usize) < ASCII_LUT {
                let existing = self.root_ascii[ch as usize];
                if existing != 0 {
                    existing
                } else {
                    let id = self.nodes.len() as u32;
                    self.nodes.push(Node::new());
                    self.root_ascii[ch as usize] = id;
                    self.nodes[0].insert_child(ch, id);
                    id
                }
            } else if let Some(existing) = self.nodes[node as usize].find_child(ch) {
                existing
            } else {
                let id = self.nodes.len() as u32;
                self.nodes.push(Node::new());
                self.nodes[node as usize].insert_child(ch, id);
                if node == 0 && (ch as usize) < ASCII_LUT {
                    self.root_ascii[ch as usize] = id;
                }
                id
            };
            node = next;
        }

        let pid = if self.nodes[node as usize].out_pat != -1 {
            self.nodes[node as usize].out_pat as usize
        } else {
            let id = self.pat_lens.len();
            self.pat_lens.push(pat.len() as u32);
            self.sub_targets.push(Vec::new());
            self.word_targets.push(Vec::new());
            self.nodes[node as usize].out_pat = id as i32;
            id
        };

        if is_whole_word {
            self.word_targets[pid].push(slot_code);
        } else {
            self.sub_targets[pid].push(slot_code);
        }
        true
    }

    #[inline]
    fn root_step(&self, ch: u16) -> u32 {
        if (ch as usize) < ASCII_LUT {
            self.root_ascii[ch as usize]
        } else {
            self.nodes[0].find_child(ch).unwrap_or(0)
        }
    }

    fn step(&self, mut state: u32, ch: u16) -> u32 {
        while state != 0 {
            if let Some(nxt) = self.nodes[state as usize].find_child(ch) {
                return nxt;
            }
            state = self.nodes[state as usize].fail;
        }
        self.root_step(ch)
    }

    #[inline]
    fn find_child_csr(&self, state: u32, ch: u16) -> Option<u32> {
        let s = state as usize;
        let start = self.edge_offsets[s] as usize;
        let end = self.edge_offsets[s + 1] as usize;
        let len = end - start;
        if len == 0 {
            return None;
        }
        if len <= 8 {
            for i in start..end {
                let k = self.edge_keys[i];
                if k == ch {
                    return Some(self.edge_targets[i]);
                }
                if k > ch {
                    return None;
                }
            }
            return None;
        }
        self.edge_keys[start..end]
            .binary_search(&ch)
            .ok()
            .map(|i| self.edge_targets[start + i])
    }

    #[inline]
    fn root_step_csr(&self, ch: u16) -> u32 {
        if (ch as usize) < ASCII_LUT {
            self.root_ascii[ch as usize]
        } else {
            self.find_child_csr(0, ch).unwrap_or(0)
        }
    }

    #[inline]
    fn step_csr(&self, mut state: u32, ch: u16) -> u32 {
        while state != 0 {
            if let Some(nxt) = self.find_child_csr(state, ch) {
                return nxt;
            }
            state = self.fails[state as usize];
        }
        self.root_step_csr(ch)
    }

    pub fn build(&mut self) {
        if self.built {
            return;
        }
        if self.nodes.is_empty() {
            self.nodes.push(Node::new());
        }
        let n_nodes = self.nodes.len();
        let mut queue: Vec<u32> = Vec::with_capacity(n_nodes);
        let root_children: Vec<u32> = self.nodes[0].edges.iter().map(|e| e.1).collect();
        for child in root_children {
            self.nodes[child as usize].fail = 0;
            self.nodes[child as usize].dict_fail = -1;
            queue.push(child);
        }
        let mut head = 0usize;
        while head < queue.len() {
            let u = queue[head];
            head += 1;
            let edges_copy: Vec<(u16, u32)> = self.nodes[u as usize].edges.clone();
            let u_fail = self.nodes[u as usize].fail;
            for (ch, v) in edges_copy {
                let f = self.step(u_fail, ch);
                self.nodes[v as usize].fail = f;
                self.nodes[v as usize].dict_fail = if self.nodes[f as usize].out_pat != -1 {
                    f as i32
                } else {
                    self.nodes[f as usize].dict_fail
                };
                queue.push(v);
            }
        }

        let mut total_edges = 0usize;
        for node in &self.nodes {
            total_edges += node.edges.len();
        }
        self.edge_offsets.clear();
        self.edge_offsets.reserve(n_nodes + 1);
        self.edge_keys.clear();
        self.edge_keys.reserve(total_edges);
        self.edge_targets.clear();
        self.edge_targets.reserve(total_edges);
        self.fails.clear();
        self.fails.reserve(n_nodes);
        self.out_pats.clear();
        self.out_pats.reserve(n_nodes);
        self.dict_fails.clear();
        self.dict_fails.reserve(n_nodes);

        let mut off = 0u32;
        for node in &mut self.nodes {
            self.edge_offsets.push(off);
            for &(k, t) in &node.edges {
                self.edge_keys.push(k);
                self.edge_targets.push(t);
            }
            off += node.edges.len() as u32;
            self.fails.push(node.fail);
            self.out_pats.push(node.out_pat);
            self.dict_fails.push(node.dict_fail);
            node.edges = Vec::new();
        }
        self.edge_offsets.push(off);
        self.built = true;
    }

    pub fn scan_begin(&mut self) {
        if !self.built {
            self.build();
        }
        self.state = 0;
        let pcount = self.pat_lens.len();
        self.seen.clear();
        self.seen.resize(pcount, 0);
        let ec = self.entry_count;
        self.pri_hit.clear();
        self.pri_hit.resize(ec, 0);
        self.pri_count.clear();
        self.pri_count.resize(ec, 0);
        self.sec_count.clear();
        self.sec_count.resize(ec, 0);
        self.tail_chars.clear();
        self.tail_base_pos = 0;
        self.chunk_global_pos = 0;
        self.pending_words.clear();
    }

    #[inline]
    fn emit_targets(&mut self, pid: usize, is_word: bool) {
        let targets = if is_word {
            &self.word_targets[pid]
        } else {
            &self.sub_targets[pid]
        };
        let ec = self.entry_count;
        for &code in targets {
            let e_idx = (code >> 2) as usize;
            if e_idx >= ec {
                continue;
            }
            if (code & 1) != 0 {
                self.sec_count[e_idx] += 1;
            } else {
                self.pri_hit[e_idx] = 1;
                if (code & 2) == 0 {
                    self.pri_count[e_idx] += 1;
                }
            }
        }
    }

    #[inline]
    fn char_before(&self, chunk: &[u16], pos_in_chunk: usize, pat_len: u64) -> Option<u16> {
        let global_end = self.chunk_global_pos + (pos_in_chunk as u64) + 1;
        if global_end <= pat_len {
            return None;
        }
        let target_global = global_end - pat_len - 1;
        if target_global >= self.chunk_global_pos {
            Some(chunk[(target_global - self.chunk_global_pos) as usize])
        } else if target_global >= self.tail_base_pos {
            let t_idx = (target_global - self.tail_base_pos) as usize;
            self.tail_chars.get(t_idx).copied()
        } else {
            None
        }
    }

    pub fn scan_chunk(&mut self, chunk: &[u16], is_last: bool) {
        if self.pat_lens.is_empty() {
            return;
        }
        if !self.built {
            self.build();
        }
        if !chunk.is_empty() && !self.pending_words.is_empty() {
            let next_ch = chunk[0];
            let pending = std::mem::take(&mut self.pending_words);
            if !is_ascii_word(next_ch) {
                for pw in pending {
                    if pw.is_boundary_before && (self.seen[pw.pid] & 2) == 0 {
                        self.seen[pw.pid] |= 2;
                        self.emit_targets(pw.pid, true);
                    }
                }
            }
        }

        let len = chunk.len();
        let mut state = self.state;
        for i in 0..len {
            let ch = chunk[i];
            if state == 0 {
                state = self.root_step_csr(ch);
                if state == 0 {
                    continue;
                }
            } else {
                state = self.step_csr(state, ch);
                if state == 0 {
                    continue;
                }
            }

            let mut cur = if self.out_pats[state as usize] != -1 {
                state as i32
            } else {
                self.dict_fails[state as usize]
            };
            while cur != -1 {
                let pid = self.out_pats[cur as usize] as usize;
                let mut mask = self.seen[pid];
                if mask != 3 {
                    if !self.sub_targets[pid].is_empty() && (mask & 1) == 0 {
                        mask |= 1;
                        self.seen[pid] = mask;
                        self.emit_targets(pid, false);
                    }
                    if !self.word_targets[pid].is_empty() && (mask & 2) == 0 {
                        let pat_len = self.pat_lens[pid] as u64;
                        let before_ok = match self.char_before(chunk, i, pat_len) {
                            None => true,
                            Some(bch) => !is_ascii_word(bch),
                        };
                        if before_ok {
                            if i + 1 < len {
                                if !is_ascii_word(chunk[i + 1]) {
                                    mask |= 2;
                                    self.seen[pid] = mask;
                                    self.emit_targets(pid, true);
                                }
                            } else if is_last {
                                mask |= 2;
                                self.seen[pid] = mask;
                                self.emit_targets(pid, true);
                            } else {
                                self.pending_words.push(PendingWordCheck {
                                    pid,
                                    is_boundary_before: true,
                                });
                            }
                        }
                    }
                }
                cur = self.dict_fails[cur as usize];
            }
        }
        self.state = state;

        if !chunk.is_empty() {
            let max_pat = self.pat_lens.iter().copied().max().unwrap_or(0) as usize;
            let keep = max_pat.saturating_add(1).min(4096);
            if keep > 0 {
                let total_end = self.chunk_global_pos + len as u64;
                if chunk.len() >= keep {
                    self.tail_chars.clear();
                    self.tail_chars.extend_from_slice(&chunk[len - keep..]);
                    self.tail_base_pos = total_end - keep as u64;
                } else {
                    self.tail_chars.extend_from_slice(chunk);
                    if self.tail_chars.len() > keep {
                        let drop_n = self.tail_chars.len() - keep;
                        self.tail_chars.drain(0..drop_n);
                    }
                    let combined_len = self.tail_chars.len();
                    self.tail_base_pos = total_end - combined_len as u64;
                }
            }
            self.chunk_global_pos += len as u64;
        }

        if is_last && !self.pending_words.is_empty() {
            let pending = std::mem::take(&mut self.pending_words);
            for pw in pending {
                if pw.is_boundary_before && (self.seen[pw.pid] & 2) == 0 {
                    self.seen[pw.pid] |= 2;
                    self.emit_targets(pw.pid, true);
                }
            }
        }
    }

    pub fn read_hits(&self, offset: usize, out_u32: &mut [u32]) -> usize {
        let max_records = out_u32.len() / 4;
        if max_records == 0 {
            return 0;
        }
        let mut written = 0usize;
        let mut idx = offset;
        let ec = self
            .entry_count
            .min(self.pri_hit.len())
            .min(self.pri_count.len())
            .min(self.sec_count.len());
        while idx < ec && written < max_records {
            if self.pri_hit[idx] != 0 || self.pri_count[idx] != 0 || self.sec_count[idx] != 0 {
                let base = written * 4;
                out_u32[base] = idx as u32;
                out_u32[base + 1] = self.pri_hit[idx] as u32;
                out_u32[base + 2] = self.pri_count[idx];
                out_u32[base + 3] = self.sec_count[idx];
                written += 1;
            }
            idx += 1;
        }
        written
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u16s(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn read_hits_before_scan_begin_returns_zero_without_panic() {
        let mut slot = AcSlot::new();
        slot.reset(10);
        let mut buf = [0u32; 16];
        assert_eq!(slot.read_hits(0, &mut buf), 0);
    }

    #[test]
    fn ac_handles_whole_word_and_chunk_boundary() {
        let mut slot = AcSlot::new();
        slot.reset(3);
        slot.add_pattern(&u16s("cat"), 0 << 2, true);
        slot.add_pattern(&u16s("cat"), (1 << 2) | 1, false);
        slot.add_pattern(&u16s("ngong"), 2 << 2, false);
        slot.build();

        slot.scan_begin();
        slot.scan_chunk(&u16s("concat c"), false);
        slot.scan_chunk(&u16s("at "), false);
        slot.scan_chunk(&u16s("ngo"), false);
        slot.scan_chunk(&u16s("ng"), true);

        let mut out = [0u32; 16];
        let n = slot.read_hits(0, &mut out);
        assert_eq!(n, 3);
        // Entry 0: whole word "cat" hit once
        assert_eq!(&out[0..4], &[0, 1, 1, 0]);
        // Entry 1: substring secondary "cat" hit once (deduped)
        assert_eq!(&out[4..8], &[1, 0, 0, 1]);
        // Entry 2: "ngong" across chunk boundary
        assert_eq!(&out[8..12], &[2, 1, 1, 0]);
    }

    #[test]
    fn ac_rejects_non_boundary_whole_word_across_chunk() {
        let mut slot = AcSlot::new();
        slot.reset(1);
        slot.add_pattern(&u16s("art"), 0 << 2, true);
        slot.build();

        slot.scan_begin();
        slot.scan_chunk(&u16s("start"), false);
        slot.scan_chunk(&u16s("ing"), true);
        let mut out = [0u32; 8];
        assert_eq!(slot.read_hits(0, &mut out), 0);

        slot.scan_begin();
        slot.scan_chunk(&u16s(" art"), false);
        slot.scan_chunk(&u16s("s"), true);
        assert_eq!(slot.read_hits(0, &mut out), 0);
    }

    #[test]
    fn ac_rejects_patterns_beyond_max_nodes() {
        let mut slot = AcSlot::new();
        slot.reset(1);
        let huge = vec![b'a' as u16; MAX_AC_NODES + 1];
        assert!(!slot.add_pattern(&huge, 0, false));
        let ok = u16s("dragon");
        assert!(slot.add_pattern(&ok, 0, false));
    }

    #[test]
    fn ac_csr_high_fanout_and_add_after_build() {
        let mut slot = AcSlot::new();
        slot.reset(16);
        for i in 0..12u32 {
            let ch = char::from_u32('a' as u32 + i).unwrap();
            slot.add_pattern(&u16s(&format!("p{ch}")), i << 2, false);
        }
        slot.build();
        assert!(slot.nodes.iter().all(|n| n.edges.is_empty()));
        assert_eq!(slot.edge_offsets.len(), slot.nodes.len() + 1);
        slot.add_pattern(&u16s("pm"), 12 << 2, false);
        slot.build();
        slot.scan_begin();
        slot.scan_chunk(&u16s("pa pg pl pm"), true);
        let mut out = [0u32; 32];
        let n = slot.read_hits(0, &mut out);
        assert_eq!(n, 4);
        assert_eq!(out[0], 0);
        assert_eq!(out[4], 6);
        assert_eq!(out[8], 11);
        assert_eq!(out[12], 12);
    }
}
