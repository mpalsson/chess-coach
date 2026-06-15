import { useState, useEffect, useRef, useMemo, useCallback } from "react";

/* ───────────────────────── Persistence shim ─────────────────────────
   In the Claude artifact sandbox, window.storage is provided. As a standalone
   app it isn't, so we back it with localStorage using the same async API shape
   (get → {value}, set, delete). This lets the identical app code persist the
   child's coins, cosmetics, progress, puzzles, and games on the device. */
if (typeof window !== "undefined" && !window.storage) {
  window.storage = {
    async get(key) {
      const v = localStorage.getItem(key);
      return v === null ? null : { key, value: v };
    },
    async set(key, value) {
      localStorage.setItem(key, value);
      return { key, value };
    },
    async delete(key) {
      localStorage.removeItem(key);
      return { key, deleted: true };
    },
  };
}

/* ───────────────────────── Chess engine ───────────────────────── */

const FILES = "abcdefgh";
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const NAME = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };

const sqName = (i) => FILES[i % 8] + (8 - Math.floor(i / 8));
const inB = (r, f) => r >= 0 && r < 8 && f >= 0 && f < 8;

function initBoard() {
  const b = Array(64).fill(null);
  const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
  for (let i = 0; i < 8; i++) {
    b[i] = { t: back[i], c: "b" };
    b[8 + i] = { t: "p", c: "b" };
    b[48 + i] = { t: "p", c: "w" };
    b[56 + i] = { t: back[i], c: "w" };
  }
  return b;
}

const initState = () => ({
  board: initBoard(),
  turn: "w",
  cr: { wK: true, wQ: true, bK: true, bQ: true },
  ep: null, // en-passant target square index
  moveCount: 0,
});

const KN = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const KG = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
const RD = [[-1,0],[1,0],[0,-1],[0,1]];
const BD = [[-1,-1],[-1,1],[1,-1],[1,1]];

function attacked(b, idx, by) {
  const r = Math.floor(idx / 8), f = idx % 8;
  const pr = by === "w" ? r + 1 : r - 1;
  for (const df of [-1, 1]) {
    if (inB(pr, f + df)) {
      const p = b[pr * 8 + f + df];
      if (p && p.c === by && p.t === "p") return true;
    }
  }
  for (const [dr, df] of KN) {
    if (inB(r + dr, f + df)) {
      const p = b[(r + dr) * 8 + f + df];
      if (p && p.c === by && p.t === "n") return true;
    }
  }
  for (const [dr, df] of KG) {
    if (inB(r + dr, f + df)) {
      const p = b[(r + dr) * 8 + f + df];
      if (p && p.c === by && p.t === "k") return true;
    }
  }
  for (const [dirs, types] of [[RD, ["r", "q"]], [BD, ["b", "q"]]]) {
    for (const [dr, df] of dirs) {
      let rr = r + dr, ff = f + df;
      while (inB(rr, ff)) {
        const p = b[rr * 8 + ff];
        if (p) {
          if (p.c === by && types.includes(p.t)) return true;
          break;
        }
        rr += dr; ff += df;
      }
    }
  }
  return false;
}

function attackers(b, idx, by) {
  // returns array of piece values attacking idx, cheapest first
  const out = [];
  const r = Math.floor(idx / 8), f = idx % 8;
  const pr = by === "w" ? r + 1 : r - 1;
  for (const df of [-1, 1]) {
    if (inB(pr, f + df)) {
      const p = b[pr * 8 + f + df];
      if (p && p.c === by && p.t === "p") out.push(1);
    }
  }
  for (const [dr, df] of KN) {
    if (inB(r + dr, f + df)) {
      const p = b[(r + dr) * 8 + f + df];
      if (p && p.c === by && p.t === "n") out.push(3);
    }
  }
  for (const [dr, df] of KG) {
    if (inB(r + dr, f + df)) {
      const p = b[(r + dr) * 8 + f + df];
      if (p && p.c === by && p.t === "k") out.push(100);
    }
  }
  for (const [dirs, types] of [[RD, ["r", "q"]], [BD, ["b", "q"]]]) {
    for (const [dr, df] of dirs) {
      let rr = r + dr, ff = f + df;
      while (inB(rr, ff)) {
        const p = b[rr * 8 + ff];
        if (p) {
          if (p.c === by && types.includes(p.t)) out.push(VAL[p.t]);
          break;
        }
        rr += dr; ff += df;
      }
    }
  }
  return out.sort((a, x) => a - x);
}

function attackerSquares(b, idx, by) {
  // squares of all `by`-colored pieces attacking idx
  const out = [];
  const r = Math.floor(idx / 8), f = idx % 8;
  const pr = by === "w" ? r + 1 : r - 1;
  for (const df of [-1, 1]) {
    if (inB(pr, f + df)) {
      const p = b[pr * 8 + f + df];
      if (p && p.c === by && p.t === "p") out.push(pr * 8 + f + df);
    }
  }
  for (const [dr, df] of KN) {
    if (inB(r + dr, f + df)) {
      const p = b[(r + dr) * 8 + f + df];
      if (p && p.c === by && p.t === "n") out.push((r + dr) * 8 + f + df);
    }
  }
  for (const [dr, df] of KG) {
    if (inB(r + dr, f + df)) {
      const p = b[(r + dr) * 8 + f + df];
      if (p && p.c === by && p.t === "k") out.push((r + dr) * 8 + f + df);
    }
  }
  for (const [dirs, types] of [[RD, ["r", "q"]], [BD, ["b", "q"]]]) {
    for (const [dr, df] of dirs) {
      let rr = r + dr, ff = f + df;
      while (inB(rr, ff)) {
        const p = b[rr * 8 + ff];
        if (p) {
          if (p.c === by && types.includes(p.t)) out.push(rr * 8 + ff);
          break;
        }
        rr += dr; ff += df;
      }
    }
  }
  return out;
}

function findKing(b, c) {
  for (let i = 0; i < 64; i++) if (b[i] && b[i].t === "k" && b[i].c === c) return i;
  return -1;
}

function pseudoMoves(st, from) {
  const { board: b, ep, cr } = st;
  const p = b[from];
  if (!p) return [];
  const r = Math.floor(from / 8), f = from % 8;
  const mv = [];
  const push = (to, flags = {}) => mv.push({ from, to, ...flags });
  const enemy = p.c === "w" ? "b" : "w";

  if (p.t === "p") {
    const dir = p.c === "w" ? -1 : 1;
    const start = p.c === "w" ? 6 : 1;
    const last = p.c === "w" ? 0 : 7;
    if (inB(r + dir, f) && !b[(r + dir) * 8 + f]) {
      push((r + dir) * 8 + f, r + dir === last ? { promo: "q" } : {});
      if (r === start && !b[(r + 2 * dir) * 8 + f]) push((r + 2 * dir) * 8 + f, { dbl: true });
    }
    for (const df of [-1, 1]) {
      if (!inB(r + dir, f + df)) continue;
      const to = (r + dir) * 8 + f + df;
      if (b[to] && b[to].c === enemy) push(to, r + dir === last ? { promo: "q" } : {});
      else if (ep === to && !b[to]) push(to, { isEP: true });
    }
  } else if (p.t === "n" || p.t === "k") {
    for (const [dr, df] of p.t === "n" ? KN : KG) {
      if (!inB(r + dr, f + df)) continue;
      const to = (r + dr) * 8 + f + df;
      if (!b[to] || b[to].c === enemy) push(to);
    }
    if (p.t === "k") {
      const home = p.c === "w" ? 60 : 4;
      if (from === home && !attacked(b, home, enemy)) {
        const ks = cr[p.c + "K"], qs = cr[p.c + "Q"];
        if (ks && !b[home + 1] && !b[home + 2] &&
            !attacked(b, home + 1, enemy) && !attacked(b, home + 2, enemy))
          push(home + 2, { castle: "K" });
        if (qs && !b[home - 1] && !b[home - 2] && !b[home - 3] &&
            !attacked(b, home - 1, enemy) && !attacked(b, home - 2, enemy))
          push(home - 2, { castle: "Q" });
      }
    }
  } else {
    const dirs = p.t === "r" ? RD : p.t === "b" ? BD : [...RD, ...BD];
    for (const [dr, df] of dirs) {
      let rr = r + dr, ff = f + df;
      while (inB(rr, ff)) {
        const to = rr * 8 + ff;
        if (!b[to]) push(to);
        else { if (b[to].c === enemy) push(to); break; }
        rr += dr; ff += df;
      }
    }
  }
  return mv;
}

function applyMove(st, m) {
  const b = st.board.slice();
  const p = b[m.from];
  const cr = { ...st.cr };
  let captured = b[m.to];
  b[m.to] = m.promo ? { t: m.promo, c: p.c } : p;
  b[m.from] = null;
  let ep = null;
  if (p.t === "p") {
    if (m.dbl) ep = (m.from + m.to) / 2;
    if (m.isEP) {
      const capSq = m.to + (p.c === "w" ? 8 : -8);
      captured = b[capSq];
      b[capSq] = null;
    }
  }
  if (m.castle) {
    const home = p.c === "w" ? 56 : 0;
    if (m.castle === "K") { b[home + 5] = b[home + 7]; b[home + 7] = null; }
    else { b[home + 3] = b[home + 0]; b[home + 0] = null; }
  }
  if (p.t === "k") { cr[p.c + "K"] = false; cr[p.c + "Q"] = false; }
  for (const [sq, key] of [[63, "wK"], [56, "wQ"], [7, "bK"], [0, "bQ"]]) {
    if (m.from === sq || m.to === sq) cr[key] = false;
  }
  return {
    state: { board: b, turn: st.turn === "w" ? "b" : "w", cr, ep, moveCount: st.moveCount + 1 },
    captured,
    piece: p,
  };
}

function legalMoves(st, from) {
  return pseudoMoves(st, from).filter((m) => {
    const { state } = applyMove(st, m);
    return !attacked(state.board, findKing(state.board, st.turn), state.turn);
  });
}

function allLegal(st) {
  const out = [];
  for (let i = 0; i < 64; i++) {
    if (st.board[i] && st.board[i].c === st.turn) out.push(...legalMoves(st, i));
  }
  return out;
}

function san(st, m, result) {
  const p = st.board[m.from];
  let s;
  if (m.castle) s = m.castle === "K" ? "O-O" : "O-O-O";
  else {
    const cap = result.captured ? "x" : "";
    if (p.t === "p") s = (cap ? FILES[m.from % 8] + "x" : "") + sqName(m.to) + (m.promo ? "=Q" : "");
    else s = p.t.toUpperCase() + cap + sqName(m.to);
  }
  const next = result.state;
  const inCheck = attacked(next.board, findKing(next.board, next.turn), st.turn);
  if (inCheck) s += allLegal(next).length === 0 ? "#" : "+";
  return s;
}

/* ───────────────────────── Coach brain ───────────────────────── */

function material(b, c) {
  let s = 0;
  for (const p of b) if (p && p.c === c) s += VAL[p.t];
  return s;
}

function analyze(prev, m, result) {
  const { state: next, captured, piece: p } = result;
  const mover = p.c;
  const enemy = mover === "w" ? "b" : "w";
  const b = next.board;
  const moveNo = Math.floor(prev.moveCount / 2) + 1;
  const early = prev.moveCount < 12;
  const notes = [];
  const marks = [];
  let glyph = "…";
  let cat = "";
  let speakLead = "";

  const inCheck = attacked(b, findKing(b, enemy), mover);
  const noReplies = allLegal(next).length === 0;

  if (inCheck && noReplies) {
    const kingSq = findKing(b, enemy);
    return {
      glyph: "#", title: "Checkmate!",
      text: `The ${enemy === "w" ? "white" : "black"} king is trapped! He can't run, no one can block, and no one can save him. That's checkmate — the game is over. Amazing job!`,
      speak: "Checkmate! The king is trapped and the game is over. Amazing job!",
      marks: attackerSquares(b, kingSq, mover).map((s) => ({ from: s, to: kingSq, k: "a" })),
    };
  }
  if (!inCheck && noReplies) {
    return {
      glyph: "½", title: "Stalemate — it's a tie",
      text: `Oh! ${enemy === "w" ? "White" : "Black"} has no moves left, but the king isn't in danger. That's called stalemate, and it means the game is a tie. Next time, leave the other king one little square to wiggle on until you're ready to trap him for real.`,
      speak: "Stalemate! No moves left, but the king is not in danger, so the game is a tie.",
      marks: [],
    };
  }

  // Is the moved piece now hanging?
  const promoSq = m.to;
  const movedVal = VAL[b[promoSq].t];
  const atk = attackers(b, promoSq, enemy).filter((v) => v < 100 || attackers(b, promoSq, mover).length === 0);
  const def = attackers(b, promoSq, mover);
  const hanging = atk.length > 0 && (def.length === 0 || atk[0] < movedVal);
  const capVal = captured ? VAL[captured.t] : 0;

  // Fork detection: moved piece attacks 2+ targets it could actually win
  let forkTargets = 0;
  const forkSquares = [];
  for (const t of pseudoMoves(next, promoSq)) {
    const v = b[t.to];
    if (!v || v.c !== enemy) continue;
    if (v.t === "k") { forkTargets++; forkSquares.push(t.to); continue; }
    if (VAL[v.t] < 3) continue;
    const defended = attackers(b, t.to, enemy).length > 0;
    if (!defended || VAL[v.t] > movedVal) { forkTargets++; forkSquares.push(t.to); }
  }

  if (m.castle) {
    glyph = "!";
    cat = "castle";
    notes.push(`You castled! Your king hopped into his safe little house behind his wall of pawns, and your rook woke up to help. One move, two great things!`);
    speakLead = "You castled! Your king is safe in his little house, and your rook woke up. Great move!";
  } else if (hanging && movedVal - capVal >= 2) {
    glyph = "??";
    cat = "hang";
    notes.push(`Uh oh! Your ${NAME[b[promoSq].t]} on ${sqName(m.to)} is standing where it can get gobbled up${def.length === 0 ? " for free" : ""}! See the red arrows? Those pieces can grab it. Before you move, always peek: can a bad guy reach that square?`);
    speakLead = `Careful! Your ${NAME[b[promoSq].t]} can get gobbled up there. Look at the red arrows!`;
    for (const s of attackerSquares(b, promoSq, enemy).slice(0, 3)) marks.push({ from: s, to: promoSq, k: "a" });
  } else if (captured && (capVal >= movedVal || !hanging)) {
    glyph = capVal >= 5 ? "!" : "·";
    const guards = attackerSquares(b, promoSq, mover).slice(0, 2);
    notes.push(`You gobbled up a ${NAME[captured.t]}! ${capVal > movedVal ? "And you got the bigger snack in the trade — super!" : guards.length ? "And see the green arrows? Your friends are protecting that square, so your piece is safe." : "Trades are like trading snacks: always check you're getting the bigger snack, or at least the same size."}`);
    speakLead = `You got their ${NAME[captured.t]}! ${capVal > movedVal ? "That's a great trade." : guards.length ? "And your friends are protecting that square. Nice." : "Nice gobble."}`;
    for (const s of guards) marks.push({ from: s, to: promoSq, k: "s" });
  } else if (captured) {
    glyph = "?!";
    cat = "hang";
    notes.push(`You took their ${NAME[captured.t]}, but careful — see the red arrows? They can gobble your piece right back, and yours is bigger! Count the gobbles before you start gobbling.`);
    speakLead = `Hmm, careful. They can gobble back — look at the red arrows. Count the gobbles first!`;
    for (const s of attackerSquares(b, promoSq, enemy).slice(0, 3)) marks.push({ from: s, to: promoSq, k: "a" });
  } else if (p.t === "q" && early && prev.moveCount < 6) {
    glyph = "?!";
    cat = "earlyQueen";
    notes.push(`Careful bringing the queen out so early! She's your strongest piece — the boss — so the little enemy pieces LOVE to chase her. While she runs away, they get stronger. Wake up your knights and bishops first.`);
    speakLead = "Careful! If the queen comes out too early, the little pieces chase her around. Knights and bishops first!";
  } else if (p.t === "n" && (m.to % 8 === 0 || m.to % 8 === 7)) {
    glyph = "?!";
    cat = "rimKnight";
    notes.push(`Your knight went to the edge of the board. Knights are jumpers — in the middle they can jump to eight squares, but at the edge only a few. Remember the rhyme: a knight on the rim is dim!`);
    speakLead = "A knight on the rim is dim! Knights love the middle, where they can jump everywhere.";
  } else if (p.t === "p" && early && [27, 28, 35, 36].includes(m.to)) {
    glyph = "!";
    notes.push(`Great! You put a pawn right in the middle. The middle is the best spot on the whole board — like standing in the middle of the playground, you can reach everything from there!`);
    speakLead = "Great! A pawn in the middle. The middle is the best spot on the whole board!";
  } else if (early && (p.t === "n" || p.t === "b") && Math.floor(m.from / 8) === (mover === "w" ? 7 : 0)) {
    glyph = "·";
    notes.push(`Nice — you woke up your ${NAME[p.t]}! At the start, wake up all your knights and bishops, then tuck your king into his castle. Try not to move the same piece twice while the others are still sleeping.`);
    speakLead = `Nice! You woke up your ${NAME[p.t]}. Wake them all up, then castle your king.`;
  } else if (inCheck) {
    glyph = "·";
    notes.push(`Check! You're attacking the king — see the arrow? — so the other player HAS to fix it right now. Checks are powerful, just make sure your check actually helps you.`);
    speakLead = "Check! The other player has to fix it right now.";
  } else {
    glyph = "·";
    notes.push(`A calm move. When nothing exciting is happening, find your sleepiest piece and give it a better job — and always peek around: is anybody's piece in danger?`);
    speakLead = "A calm move. Find your sleepiest piece and give it a better job.";
  }

  if (m.promo) {
    glyph = "!";
    notes.unshift(`WOW! Your little pawn marched all the way across the board and turned into a QUEEN! Brave pawns that walk to the very end get the biggest prize in chess.`);
    speakLead = "Wow! Your little pawn became a queen! " + speakLead;
  }
  if (forkTargets >= 2 && glyph !== "??") {
    glyph = "!";
    notes.push(`And look at the arrows — your ${NAME[b[promoSq].t]} is attacking TWO things at once! That's called a fork. They can only save one of them. Tricky, tricky!`);
    speakLead += " And that's a fork — two attacks at once! Look at the arrows. They can only save one.";
    for (const s of forkSquares.slice(0, 3)) marks.push({ from: promoSq, to: s, k: "a" });
  }
  if (inCheck && glyph !== "??") {
    if (!speakLead.includes("Check")) speakLead += " And it's check, too!";
    const kingSq = findKing(b, enemy);
    for (const s of attackerSquares(b, kingSq, mover)) marks.push({ from: s, to: kingSq, k: "a" });
  }

  return {
    glyph,
    cat,
    title: `Move ${moveNo} — ${mover === "w" ? "White" : "Black"}`,
    text: notes.join(" "),
    speak: speakLead,
    marks,
  };
}

/* ───────────────── Engine: alpha-beta search with strength levels ───────────────── */

// Piece-square tables (white's perspective, index 0 = a8 … 63 = h1).
// Black reads the mirrored square (idx ^ 56).
const PST = {
  p: [
    0,0,0,0,0,0,0,0,
    50,50,50,50,50,50,50,50,
    10,10,20,30,30,20,10,10,
    5,5,10,25,25,10,5,5,
    0,0,0,20,20,0,0,0,
    5,-5,-10,0,0,-10,-5,5,
    5,10,10,-20,-20,10,10,5,
    0,0,0,0,0,0,0,0,
  ],
  n: [
    -50,-40,-30,-30,-30,-30,-40,-50,
    -40,-20,0,0,0,0,-20,-40,
    -30,0,10,15,15,10,0,-30,
    -30,5,15,20,20,15,5,-30,
    -30,0,15,20,20,15,0,-30,
    -30,5,10,15,15,10,5,-30,
    -40,-20,0,5,5,0,-20,-40,
    -50,-40,-30,-30,-30,-30,-40,-50,
  ],
  b: [
    -20,-10,-10,-10,-10,-10,-10,-20,
    -10,0,0,0,0,0,0,-10,
    -10,0,5,10,10,5,0,-10,
    -10,5,5,10,10,5,5,-10,
    -10,0,10,10,10,10,0,-10,
    -10,10,10,10,10,10,10,-10,
    -10,5,0,0,0,0,5,-10,
    -20,-10,-10,-10,-10,-10,-10,-20,
  ],
  r: [
    0,0,0,0,0,0,0,0,
    5,10,10,10,10,10,10,5,
    -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5,
    0,0,0,5,5,0,0,0,
  ],
  q: [
    -20,-10,-10,-5,-5,-10,-10,-20,
    -10,0,0,0,0,0,0,-10,
    -10,0,5,5,5,5,0,-10,
    -5,0,5,5,5,5,0,-5,
    0,0,5,5,5,5,0,-5,
    -10,5,5,5,5,5,0,-10,
    -10,0,5,0,0,0,0,-10,
    -20,-10,-10,-5,-5,-10,-10,-20,
  ],
  k: [
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20,
    -10,-20,-20,-20,-20,-20,-20,-10,
    20,20,0,0,0,0,20,20,
    20,30,10,0,0,10,30,20,
  ],
};

const MATE = 100000;

function evalWhite(b) {
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p) continue;
    const base = VAL[p.t] * 100 + PST[p.t][p.c === "w" ? i : i ^ 56];
    s += p.c === "w" ? base : -base;
  }
  return s;
}

const moveOrderScore = (st, m) => {
  const victim = m.isEP ? { t: "p" } : st.board[m.to];
  let s = victim ? 1000 + VAL[victim.t] * 10 - VAL[st.board[m.from].t] : 0;
  if (m.promo) s += 900;
  return s;
};

function qsearch(st, alpha, beta, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 255) === 0 && Date.now() > ctx.deadline) ctx.abort = true;
  if (ctx.abort) return alpha;
  const standPat = (st.turn === "w" ? 1 : -1) * evalWhite(st.board);
  if (standPat >= beta) return standPat;
  let best = standPat;
  if (standPat > alpha) alpha = standPat;
  const caps = [];
  for (let i = 0; i < 64; i++) {
    if (st.board[i] && st.board[i].c === st.turn) {
      for (const m of pseudoMoves(st, i)) {
        if (st.board[m.to] || m.isEP || m.promo) caps.push(m);
      }
    }
  }
  caps.sort((a, b) => moveOrderScore(st, b) - moveOrderScore(st, a));
  for (const m of caps) {
    const { state } = applyMove(st, m);
    if (attacked(state.board, findKing(state.board, st.turn), state.turn)) continue;
    const score = -qsearch(state, -beta, -alpha, ctx);
    if (ctx.abort) return best;
    if (score > best) best = score;
    if (score >= beta) return score;
    if (score > alpha) alpha = score;
  }
  return best;
}

function negamax(st, depth, alpha, beta, ply, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 255) === 0 && Date.now() > ctx.deadline) ctx.abort = true;
  if (ctx.abort) return alpha;
  if (depth === 0) return qsearch(st, alpha, beta, ctx);
  const moves = [];
  for (let i = 0; i < 64; i++) {
    if (st.board[i] && st.board[i].c === st.turn) moves.push(...pseudoMoves(st, i));
  }
  moves.sort((a, b) => moveOrderScore(st, b) - moveOrderScore(st, a));
  let legalCount = 0;
  let best = -Infinity;
  for (const m of moves) {
    const { state } = applyMove(st, m);
    if (attacked(state.board, findKing(state.board, st.turn), state.turn)) continue;
    legalCount++;
    const score = -negamax(state, depth - 1, -beta, -alpha, ply + 1, ctx);
    if (ctx.abort) return best === -Infinity ? alpha : best;
    if (score > best) best = score;
    if (score >= beta) return score;
    if (score > alpha) alpha = score;
  }
  if (legalCount === 0) {
    const inCheck = attacked(st.board, findKing(st.board, st.turn), st.turn === "w" ? "b" : "w");
    return inCheck ? -(MATE - ply) : 0;
  }
  return best;
}

const LEVELS = [
  { elo: 600,  label: "Beginner", time: 150,  maxDepth: 2, noise: 170 },
  { elo: 1000, label: "Casual",   time: 350,  maxDepth: 3, noise: 75 },
  { elo: 1400, label: "Club",     time: 800,  maxDepth: 4, noise: 30 },
  { elo: 1800, label: "Strong",   time: 1500, maxDepth: 5, noise: 10 },
  { elo: 2200, label: "Expert",   time: 2600, maxDepth: 6, noise: 0 },
];

function engineMove(st, level) {
  const rootMoves = allLegal(st);
  if (!rootMoves.length) return null;
  if (rootMoves.length === 1) return rootMoves[0];

  const ctx = { deadline: Date.now() + level.time, nodes: 0, abort: false };
  // Noise-based selection needs exact root scores, so search each move with a
  // full window. With zero noise, a shared alpha bound is faster and argmax is
  // still exact for the best move.
  const fullWindow = level.noise > 0;
  let entries = rootMoves.map((m) => ({ m, score: moveOrderScore(st, m) }));
  let completed = null;

  for (let depth = 1; depth <= level.maxDepth && !ctx.abort; depth++) {
    entries.sort((a, b) => b.score - a.score);
    const round = [];
    let alpha = -Infinity;
    for (const e of entries) {
      const { state } = applyMove(st, e.m);
      const score = -negamax(state, depth - 1, -Infinity, fullWindow ? Infinity : -alpha, 1, ctx);
      if (ctx.abort) break;
      round.push({ m: e.m, score });
      if (score > alpha) alpha = score;
    }
    if (round.length === entries.length) {
      completed = round;
      entries = round.map((e) => ({ ...e }));
      if (alpha >= MATE - 50) break; // found a forced mate, stop early
    }
  }

  const pool = completed || entries.map((e) => ({ m: e.m, score: e.score }));
  let best = null, bestScore = -Infinity;
  for (const e of pool) {
    const s = e.score + (level.noise ? (Math.random() * 2 - 1) * level.noise : 0);
    if (s > bestScore) { bestScore = s; best = e.m; }
  }
  return best || rootMoves[0];
}

// Compare a played move against the engine's best in the same position.
// Returns null when the position is forced or the search couldn't finish.
function bestMoveInfo(st, played) {
  if (!played) return null;
  const moves = allLegal(st);
  if (moves.length < 2) return null;
  const ctx = { deadline: Date.now() + 650, nodes: 0, abort: false };
  let entries = moves.map((m) => ({ m, score: moveOrderScore(st, m) }));
  let completed = null;
  for (let depth = 1; depth <= 4 && !ctx.abort; depth++) {
    entries.sort((a, b) => b.score - a.score);
    const round = [];
    for (const e of entries) {
      const { state } = applyMove(st, e.m);
      const score = -negamax(state, depth - 1, -Infinity, Infinity, 1, ctx);
      if (ctx.abort) break;
      round.push({ m: e.m, score });
    }
    if (round.length === entries.length) entries = (completed = round).map((e) => ({ ...e }));
  }
  if (!completed) return null;
  let best = completed[0];
  for (const e of completed) if (e.score > best.score) best = e;
  const playedEntry = completed.find((e) => e.m.from === played.from && e.m.to === played.to && e.m.promo === played.promo);
  if (!playedEntry) return null;
  return { best: best.m, gap: best.score - playedEntry.score };
}

/* ───────────────────────── Concept library ───────────────────────── */

const CONCEPTS = [
  { name: "How to start a game", text: "Three jobs at the start of every game. One: put a pawn in the middle — the middle is the best spot on the board. Two: wake up your knights and bishops so they can join the fun. Three: castle, so your king hides in his safe little house. Try not to move the same piece twice while the others are still sleeping, and keep your queen home until the coast is clear." },
  { name: "Forks", text: "A fork is when one of your pieces attacks two things at the same time. The other player can only save one — so you get the other! Knights are the best at forks because they jump in funny L shapes that are hard to see coming. When you spot two enemy pieces with no guards, ask: can one of my pieces attack both?" },
  { name: "Pins", text: "A pin is when a piece is stuck and can't move, because something super important is hiding right behind it. Imagine a guard standing in a doorway, protecting the king behind him — if the guard moves, the king is in trouble! A pinned piece is a frozen piece, so you can attack it again and again." },
  { name: "Skewers", text: "A skewer is like a shish kebab! You attack a big important piece, it has to run away, and then — poke! — you grab the smaller piece that was hiding behind it. It's a pin turned backwards: the big one is in front this time." },
  { name: "Surprise attacks", text: "Here's a sneaky one: move a piece out of the way, and SURPRISE — the piece behind it was aiming at the enemy all along! It's like opening a door and a tiger jumps out. The best version gives check at the same time, so your other piece can grab anything it wants while the king runs." },
  { name: "Keep the king safe", text: "Your king is the whole game, so keep him cozy! Castle early, and keep his three pawn blankets tucked in front of him. If the blankets wander off, bad guys can sneak into his bedroom. When you attack the OTHER king, count your attackers and their defenders — you need more attackers than they have defenders." },
  { name: "Pawn walls", text: "Pawns are your little wall. A pawn standing all alone, or two pawns stacked on the same line, get sad — your big pieces have to babysit them. But a pawn with no enemy pawns in its way is a hero pawn! March him to the end of the board and he turns into a queen." },
  { name: "Count before you gobble", text: "Before you gobble a piece that has a guard, count the gobbles! I take, they take back, I take again... then add it up. If you ate bigger snacks than you lost, it's a good trade. Most chess oopsies happen because somebody forgot to count. Count first, gobble second!" },
];

/* ───────────────────────── Opening library ───────────────────────── */

const SQ = (n) => (8 - +n[1]) * 8 + FILES.indexOf(n[0]);
const mv = (uci, sanText, note, marks = []) => ({
  from: SQ(uci.slice(0, 2)),
  to: SQ(uci.slice(2, 4)),
  san: sanText,
  note,
  marks: marks.map(([a, b, k]) => ({ from: SQ(a), to: SQ(b), k })),
});

const OPENINGS = [
  {
    name: "Italian Game", side: "w", tag: "The best first opening to learn",
    intro: "The Italian Game is a great first opening. The plan is simple: pawn in the middle, wake up the knight and the bishop, then hide the king in his house.",
    line: [
      mv("e2e4", "e4", "Put a pawn right in the middle! The middle is the best spot on the whole board."),
      mv("e7e5", "e5", "Black puts a pawn in the middle too. Fair is fair."),
      mv("g1f3", "Nf3", "Wake up the knight — and look at the red arrow, he's already attacking Black's pawn! One move, two jobs.", [["f3","e5","a"]]),
      mv("b8c6", "Nc6", "Black wakes up a knight to protect the pawn — see the green arrow guarding it.", [["c6","e5","s"]]),
      mv("f1c4", "Bc4", "Wake up the bishop and point him at f7 — follow the arrow! That's the squishiest spot in Black's whole camp. Only the king protects it.", [["c4","f7","a"]]),
      mv("f8c5", "Bc5", "Black copies you and points a bishop at YOUR squishy spot.", [["c5","f2","a"]]),
      mv("c2c3", "c3", "A tiny pawn step with a big dream: see the gold arrow? He wants to help a friend march to d4 later and grab even more of the middle.", [["c3","d4","i"]]),
      mv("g8f6", "Nf6", "Black's other knight wakes up and peeks at your middle pawn — red arrow!", [["f6","e4","a"]]),
      mv("d2d3", "d3", "This little pawn protects your middle pawn — green arrow means 'I've got you, buddy.' Now your team is sturdy.", [["d3","e4","s"]]),
      mv("d7d6", "d6", "Black does the very same thing.", [["d6","e5","s"]]),
      mv("e1g1", "O-O", "Castle! Your king hops into his safe little house and your rook wakes up. Pawn in the middle, pieces awake, king safe — a perfect start!"),
    ],
    outro: "That's the Italian Game! Remember the little song: pawn in the middle, knight, bishop, castle. Now keep playing — I'll be Black!",
  },
  {
    name: "Ruy Lopez", side: "w", tag: "Bother the bodyguard!",
    intro: "The Ruy Lopez is a very old and very strong opening. The trick: your bishop bothers the knight whose job is guarding Black's middle pawn.",
    line: [
      mv("e2e4", "e4", "Pawn in the middle!"),
      mv("e7e5", "e5", "Black grabs the middle too."),
      mv("g1f3", "Nf3", "Wake the knight — he attacks Black's pawn right away. Red arrow!", [["f3","e5","a"]]),
      mv("b8c6", "Nc6", "Black's knight comes to be the pawn's bodyguard — see his green guarding arrow.", [["c6","e5","s"]]),
      mv("f1b5", "Bb5", "Here's the trick! Look at the arrows: your bishop attacks the BODYGUARD, and the bodyguard is guarding the pawn. Bother the bodyguard, and the pawn isn't safe!", [["b5","c6","a"],["c6","e5","s"]]),
      mv("a7a6", "a6", "Black's little pawn says SHOO to your bishop.", [["a6","b5","a"]]),
      mv("b5a4", "Ba4", "Step back a little — but the arrow shows you're STILL staring at that knight. Don't stop bothering the bodyguard!", [["a4","c6","a"]]),
      mv("g8f6", "Nf6", "Black wakes another knight, and he peeks at your middle pawn.", [["f6","e4","a"]]),
      mv("e1g1", "O-O", "Castle anyway! If Black grabs your pawn, you know a trick to win the piece right back. Sneaky coaches call that a trap!"),
      mv("f8e7", "Be7", "Black is careful and doesn't take it. Smart."),
      mv("f1e1", "Re1", "Your rook slides over to guard the middle pawn — green arrow. Now your team is strong everywhere.", [["e1","e4","s"]]),
    ],
    outro: "That's the Ruy Lopez! The big idea: bother the bodyguard knight, castle fast, and let your rook guard the middle. Keep playing — I'll be Black!",
  },
  {
    name: "Queen's Gambit", side: "w", tag: "The sneaky pawn present",
    intro: "The Queen's Gambit looks like you're giving away a pawn for free — but it's a trick! You're really tugging on Black's middle.",
    line: [
      mv("d2d4", "d4", "Put the queen's pawn in the middle. The queen already protects him — nice and safe."),
      mv("d7d5", "d5", "Black takes some middle too."),
      mv("c2c4", "c4", "The famous move! It LOOKS like a free pawn, but follow the red arrow — it's really tugging on Black's middle pawn. If Black takes, you get it back later AND get a bigger middle.", [["c4","d5","a"]]),
      mv("e7e6", "e6", "Black says 'no thank you' and protects the middle pawn instead — green arrow.", [["e6","d5","s"]]),
      mv("b1c3", "Nc3", "Wake your knight — now TWO of your pieces push on Black's middle pawn.", [["c3","d5","a"]]),
      mv("g8f6", "Nf6", "Black's knight comes to help guard it.", [["f6","d5","s"]]),
      mv("c1g5", "Bg5", "Your bishop grabs that knight in a PIN! Follow the gold arrow: the knight can't move, because the queen is hiding right behind him.", [["g5","f6","a"],["g5","d8","i"]]),
      mv("f8e7", "Be7", "Black puts a bishop in the way to break the pin — and it guards the knight too.", [["e7","f6","s"]]),
      mv("e2e3", "e3", "A little pawn step: it protects your middle pawn and lets your other bishop peek out the window.", [["e3","d4","s"]]),
      mv("e8g8", "O-O", "Black's king hides in his little house."),
      mv("g1f3", "Nf3", "Wake your last knight — he guards your middle pawn too. You'll castle next; your team is ready!", [["f3","d4","s"]]),
    ],
    outro: "That's the Queen's Gambit! Remember: that pawn isn't a present — it's a tug on Black's middle. Keep playing — I'll be Black!",
  },
  {
    name: "London System", side: "w", tag: "Build the same cozy fort",
    intro: "The London System is like building the same cozy fort every single game. Easy to remember, hard to knock down!",
    line: [
      mv("d2d4", "d4", "Pawn in the middle — and the queen already protects him."),
      mv("d7d5", "d5", "Black takes middle space too."),
      mv("c1f4", "Bf4", "THE London move! Let this bishop OUT of the fort before you build the wall — see his long gold road across the board? If you build the wall first, he's stuck inside forever.", [["f4","b8","i"]]),
      mv("g8f6", "Nf6", "Black wakes up a knight."),
      mv("e2e3", "e3", "Now build the wall behind the bishop — green arrow holding up your middle. See? The bishop is already outside, happy as can be.", [["e3","d4","s"]]),
      mv("e7e6", "e6", "Black builds a wall too — but look, Black's bishop got stuck INSIDE. Yours didn't!", [["e6","d5","s"]]),
      mv("g1f3", "Nf3", "Wake the knight — he watches the middle. In the London, your pieces go to the same cozy spots every single game.", [["f3","e5","i"]]),
      mv("f8d6", "Bd6", "Black's bishop wants to trade with your good bishop — red arrow.", [["d6","f4","a"]]),
      mv("f4g3", "Bg3", "Slide back! And here's the secret: if Black ever takes him there, your h-pawn gobbles back — gold arrow — and your rook gets a wide-open road.", [["h2","g3","i"]]),
      mv("e8g8", "O-O", "Black's king goes into his house."),
      mv("f1d3", "Bd3", "Your other bishop points straight at Black's king's house — follow the arrow all the way to h7! Fort finished.", [["d3","h7","i"]]),
    ],
    outro: "That's the London fort! The same fort every game: pawn in the middle, bishop OUT, wall up, knights awake. Keep playing!",
  },
  {
    name: "Sicilian Defense", side: "b", tag: "Fight back from the side!",
    intro: "The Sicilian is Black's favorite way to fight back! Instead of copying White, you attack from the side.",
    line: [
      mv("e2e4", "e4", "White grabs the middle. Watch what we do — we're NOT going to copy..."),
      mv("c7c5", "c5", "The Sicilian! See the arrow? Your side pawn is watching the d4 square, ready to trade himself for White's BIG middle pawn. A side pawn for a middle pawn — what a deal!", [["c5","d4","a"]]),
      mv("g1f3", "Nf3", "White gets ready to push the other middle pawn."),
      mv("d7d6", "d6", "Your little pawn guards an important square — gold arrow — and opens a door for your bishop.", [["d6","e5","i"]]),
      mv("d2d4", "d4", "Here comes White's big push!"),
      mv("c5d4", "cxd4", "Gobble it! You just traded your side pawn for White's middle pawn. That was the whole plan!"),
      mv("f3d4", "Nxd4", "White's knight gobbles back."),
      mv("g8f6", "Nf6", "Wake your knight — and the red arrow shows he's already poking White's middle pawn. Two jobs, one move!", [["f6","e4","a"]]),
      mv("b1c3", "Nc3", "White's knight has to come guard it — green arrow.", [["c3","e4","s"]]),
      mv("a7a6", "a6", "A teeny pawn step with a big job: it shoos enemy pieces away from the b5 square forever — gold arrow — and gets YOUR pawns ready to march.", [["a6","b5","i"]]),
    ],
    outro: "That's the Sicilian! Remember: trade your side pawn for their middle pawn, then wake everybody up. Keep playing — I'll be White!",
  },
  {
    name: "Caro-Kann", side: "b", tag: "Let the bishop out first!",
    intro: "The Caro-Kann is the cozy, super-sturdy way to play Black. The best part: your bishop escapes before the door closes!",
    line: [
      mv("e2e4", "e4", "White grabs the middle."),
      mv("c7c6", "c6", "A quiet little helper pawn. See the gold arrow? He's getting ready to hold hands with his friend next door.", [["c6","d5","i"]]),
      mv("d2d4", "d4", "White grabs even more space."),
      mv("d7d5", "d5", "Now push to the middle! The red arrow shows your pawn attacking White's — and he's brave, because his helper is holding his hand.", [["d5","e4","a"],["c6","d5","s"]]),
      mv("b1c3", "Nc3", "White's knight protects the pawn you're attacking.", [["c3","e4","s"]]),
      mv("d5e4", "dxe4", "Gobble! Now White's knight has to come all the way over to you."),
      mv("c3e4", "Nxe4", "There he comes."),
      mv("c8f5", "Bf5", "The magic move! Your bishop runs OUT the door before it closes — and look, he's even poking White's knight! Bishops who wait too long get locked inside. Not yours!", [["f5","e4","a"]]),
      mv("e4g3", "Ng3", "White's knight pokes back at your bishop.", [["g3","f5","a"]]),
      mv("f5g6", "Bg6", "Just step back — your bishop is safe and happy. Your fort is super strong now."),
    ],
    outro: "That's the Caro-Kann! Remember: helper pawn first, push the middle, and let your bishop out before the door shuts. Keep playing — I'll be White!",
  },
  {
    name: "French Defense", side: "b", tag: "Knock the wall down from the bottom",
    intro: "The French Defense is a fort with a secret plan: attack White's pawn wall at the BOTTOM, where it's weakest.",
    line: [
      mv("e2e4", "e4", "White grabs the middle."),
      mv("e7e6", "e6", "A small step — see the gold arrow? It gives your next pawn a bodyguard.", [["e6","d5","i"]]),
      mv("d2d4", "d4", "White builds a big wall."),
      mv("d7d5", "d5", "Push back at the middle right away! Red arrow on White's pawn — and your bodyguard has your back.", [["d5","e4","a"],["e6","d5","s"]]),
      mv("e4e5", "e5", "White's pawn marches past, and the walls lock together like building blocks."),
      mv("c7c5", "c5", "Here's the secret: attack the BOTTOM of White's wall! Follow the arrow to d4. Walls fall down from the bottom, not the top.", [["c5","d4","a"]]),
      mv("c2c3", "c3", "White props up the wall.", [["c3","d4","s"]]),
      mv("b8c6", "Nc6", "Send your knight to push on the bottom brick too — now TWO red arrows!", [["c6","d4","a"]]),
      mv("g1f3", "Nf3", "White protects it again.", [["f3","d4","s"]]),
      mv("d8b6", "Qb6", "Now even the queen joins in! Look at all the arrows pushing on that one brick — and she's peeking at b2 as a bonus. Keep pushing the bottom of the wall!", [["b6","d4","a"],["b6","b2","a"]]),
    ],
    outro: "That's the French! The magic rule: attack a pawn wall at its bottom brick. Keep playing — I'll be White!",
  },
];


/* ───────────────────────── Middle-game plans & journey ───────────────────────── */

const plan = (text, marks = []) => ({ text, marks: marks.map(([a, b, k]) => ({ from: SQ(a), to: SQ(b), k })) });

const PLANS = {
  "Italian Game": [
    plan("Plan one: the rook says hello! Slide your rook to e1 — see the arrow — where he guards your middle pawn and stares down the whole middle road.", [["f1","e1","i"],["e1","e4","s"]]),
    plan("Plan two: the sleepy knight's secret path! Your other knight takes the scenic route: hop to d2, then to f1 after the rook moves, then to g3. From g3 he watches Black's king's house!", [["b1","d2","i"],["d2","f1","i"],["f1","g3","i"]]),
    plan("Plan three: the big push! When your whole team is ready, push your middle pawn to d4 — a friend already supports that square. BOOM — the middle is yours.", [["d3","d4","i"],["c3","d4","s"]]),
  ],
  "Ruy Lopez": [
    plan("Plan one: build the giant middle! Little step c3 first, then the big push to d4 — your pawns take over the whole middle of the board.", [["c2","c3","i"],["d2","d4","i"]]),
    plan("Plan two: the Spanish knight dance! Your knight takes his famous walk: d2, then f1, then g3 — landing right where he can bother Black's king.", [["b1","d2","i"],["d2","f1","i"],["f1","g3","i"]]),
    plan("Plan three: the sneaky bishop! Later, tuck your bishop back to c2 — from there he secretly stares ALL the way at h7, right next to Black's king.", [["a4","c2","i"],["c2","h7","i"]]),
  ],
  "Queen's Gambit": [
    plan("Plan one: castle first! Always finish your fort before the big fight starts.", [["e1","g1","i"]]),
    plan("Plan two: the rook races to the c-file! That road can swing open after pawn trades — get your rook there FIRST and you own it.", [["a1","c1","i"],["c1","c8","i"]]),
    plan("Plan three: the little pawn march! Send your a and b pawns marching at Black's queen-side. Two little soldiers can make Black's whole wall crumbly.", [["b2","b4","i"],["a2","a4","i"]]),
  ],
  "London System": [
    plan("Plan one: finish the fort! Castle, knight to d2, and the little c3 step. Same cozy fort, every game.", [["e1","g1","i"],["b1","d2","i"],["c2","c3","i"]]),
    plan("Plan two: the super square! Jump your knight to e5 — the strongest square in the whole London. From there he sees everything.", [["f3","e5","i"]]),
    plan("Plan three: the king-side storm! Your bishop already stares at h7. Bring friends — even the little h-pawn can march up to join the attack on the king's house!", [["d3","h7","i"],["h2","h4","i"]]),
  ],
  "Sicilian Defense": [
    plan("Plan one: the brave middle push! Get ready to push your e-pawn to e5 — it shouts at White's knight and grabs your share of the middle.", [["e7","e5","i"],["e5","d4","a"]]),
    plan("Plan two: march the b-pawn! Push it to b5 — the queen's side is YOUR side of the board. Your little pawns charge while White looks the other way.", [["b7","b5","i"]]),
    plan("Plan three: the rook's secret road! Remember the trade at the start? It opened the c-file just for you. Slide your rook to c8 and own that road.", [["a8","c8","i"],["c8","c1","i"]]),
  ],
  "Caro-Kann": [
    plan("Plan one: build the little house! Pawn to e6, knight out, then castle. Your fort gets super snug.", [["e7","e6","i"],["g8","f6","i"],["e8","g8","i"]]),
    plan("Plan two: the granite middle! After pawn to e6, BOTH your helper pawns guard the d5 square like glue. Nobody gets through the middle.", [["c6","d5","i"],["e7","e6","i"]]),
    plan("Plan three: happy trades! Your bishop is already outside the fort, so trading pieces is GOOD for you. Every trade makes your sturdy fort even harder to beat.", [["g6","b1","i"]]),
  ],
  "French Defense": [
    plan("Plan one: the side-door knight! The pawn wall blocks his favorite square, so your knight takes the side door: h6, then f5 — where he pokes d4 too!", [["g8","h6","i"],["h6","f5","i"],["f5","d4","a"]]),
    plan("Plan two: gobble at the right moment! Sometimes take with c5 right when it hurts most — and White's wall starts to crumble from the bottom.", [["c5","d4","a"]]),
    plan("Plan three: the sneaky bishop's side gate! Your sleepy light bishop tiptoes to d7, then out to b5, and finally joins the game.", [["c8","d7","i"],["d7","b5","i"]]),
  ],
};

// Journey order: easiest chapters first (indices into OPENINGS)
const JOURNEY = [0, 3, 2, 1, 5, 6, 4];

/* ───────────────────────── Gamification: shop, ranks, rewards ───────────────────────── */

const BOARD_THEMES = {
  forest:   { name: "Forest", light: "#E9E5D6", dark: "#66755F", price: 0 },
  ocean:    { name: "Ocean Blue", light: "#CDECFF", dark: "#2E86DE", price: 40 },
  bubblegum:{ name: "Bubblegum", light: "#FFE3F1", dark: "#FF6FB5", price: 60 },
  lava:     { name: "Lava", light: "#FFE0B2", dark: "#FF6B35", price: 60 },
  grape:    { name: "Grape", light: "#EAD9FF", dark: "#8E44E8", price: 80 },
  jungle:   { name: "Jungle", light: "#D7F5C4", dark: "#2EA84F", price: 80 },
  rainbow:  { name: "Sunset", light: "#FFF1B8", dark: "#FF8FA3", price: 120 },
};

const SOLID = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const OUTLINE = { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" };
// All piece sets use real chess silhouettes (a knight always looks like a
// knight) so shapes stay constant while he's learning — only the colors change.
const PIECE_SETS = {
  classic:  { name: "Classic", kind: "glyph", white: "#FFFFFF", black: "#1E1A12", glyphs: SOLID, price: 0 },
  candy:    { name: "Candy Pop", kind: "glyph", white: "#FFFFFF", black: "#D6246E", glyphs: SOLID, price: 40 },
  sky:      { name: "Sky & Sun", kind: "glyph", white: "#FFE65C", black: "#1E6FD6", glyphs: SOLID, price: 60 },
  lime:     { name: "Lime & Berry", kind: "glyph", white: "#D8FF6B", black: "#7B1FA2", glyphs: SOLID, price: 80 },
  flame:    { name: "Fire & Ice", kind: "glyph", white: "#6BD5FF", black: "#FF5722", glyphs: SOLID, price: 100 },
  bold:     { name: "Bold Outline", kind: "glyph", white: "#FFFFFF", black: "#111111", glyphs: OUTLINE, price: 120 },
};

const RANKS = [
  { name: "Beginner Pawn", min: 0, icon: "♟" },
  { name: "Brave Knight", min: 60, icon: "♞" },
  { name: "Clever Bishop", min: 160, icon: "♝" },
  { name: "Mighty Rook", min: 320, icon: "♜" },
  { name: "Royal Queen", min: 560, icon: "♛" },
  { name: "Grand Champion", min: 900, icon: "♚" },
];
const rankFor = (earned) => { let r = RANKS[0]; for (const x of RANKS) if (earned >= x.min) r = x; return r; };
const nextRank = (earned) => RANKS.find((x) => x.min > earned) || null;

const REWARD = {
  puzzleSolve: 15, puzzleNoHint: 8, openingStar: 30,
  gameFinish: 10, gameWin: 15, goodHabit: 5, dailyFirst: 10,
};

/* ───────────────────────── Puzzles ───────────────────────── */

// Parse a FEN board + side-to-move into our state shape.
function fromFEN(fen) {
  const [rows, turn] = fen.split(" ");
  const board = Array(64).fill(null);
  let i = 0;
  for (const ch of rows) {
    if (ch === "/") continue;
    if (/\d/.test(ch)) { i += +ch; continue; }
    const c = ch === ch.toUpperCase() ? "w" : "b";
    board[i] = { t: ch.toLowerCase(), c };
    i++;
  }
  return { board, turn: turn === "b" ? "b" : "w", cr: { wK: false, wQ: false, bK: false, bQ: false }, ep: null, moveCount: 0 };
}

const pmv = (uci) => ({ from: SQ(uci.slice(0, 2)), to: SQ(uci.slice(2, 4)), promo: uci[4] || null });

// Each puzzle is a forced sequence the child plays (his moves are the odd ones;
// the opponent's forced replies happen automatically). steps[] carries the
// prompt + 3-rung hint ladder for each of HIS moves.
const PUZZLES = [
  {
    id: "fork1", theme: "Knight forks", level: 1,
    fen: "r3k3/8/8/1N6/8/8/8/4K3 w",
    intro: "White to move. Your knight can jump to a magic square that attacks the king AND the rook at the same time. Find it!",
    line: ["b5c7", "c7a8"],
    steps: [
      { prompt: "Jump your knight to the square that attacks BOTH the black king and the black rook.",
        hints: ["Look where your knight can jump near the black pieces.", "Knight to c7 — it gives check AND attacks the rook!", "Knight to c7 — check! Now the king must move, and the rook can't escape."] },
      { prompt: "The king moved out of check. Now gobble the rook!", helper: true,
        hints: ["The rook is yours now — take it!", "Knight takes the rook on a8.", "Knight takes a8 — you won the rook with a fork!"] },
    ],
    win: "That's a fork! Your knight attacked two things at once, so the king had to move and you grabbed the rook. Knights are the best forkers!",
  },
  {
    id: "fork2", theme: "Rook power", level: 2,
    fen: "r3k3/8/8/8/8/8/8/4K2R w",
    intro: "White to move. Use your rook to check the king first, then swing across to win the other rook. Two moves!",
    line: ["h1h8", "h8a8"],
    steps: [
      { prompt: "Slide your rook up to the back row to check the black king.",
        hints: ["Slide your rook all the way up the h-file.", "Rook to h8 — check!", "Rook to h8 — check! The king has to move, and look what's waiting on the back row."] },
      { prompt: "Check done, king moved. Now zoom across and grab the other rook!", helper: true,
        hints: ["Your rook can slide all the way across the back row.", "Rook takes the rook on a8.", "Rook takes a8 — you won it! Even rooks can attack two things in a row."] },
    ],
    win: "Check first, then gobble! You used the back row to win a whole rook. Always look for moves that do two jobs.",
  },
  {
    id: "backrank1", theme: "Trapping the king", level: 2,
    fen: "6k1/5ppp/8/8/8/8/8/R5K1 w",
    intro: "White to move. The black king is stuck behind his own pawns. Can you trap him on the back row?",
    line: ["a1a8"],
    steps: [{
      prompt: "Send your rook to the back row where the king lives. His own pawns block his escape!",
      hints: ["Your rook wants the back row, all the way up.", "Rook to a8 — the king's pawns are blocking his escape!", "Rook to a8 — checkmate! The pawns trap their own king. That's the back-rank mate."],
    }],
    win: "Back-rank checkmate! The king's own pawns trapped him. Watch for this in your games!",
  },
  {
    id: "deflect1", theme: "Trapping the king", level: 3,
    fen: "6k1/5ppp/8/8/8/8/8/3R2K1 w",
    intro: "White to move. The black king is boxed in by his pawns. Can you find checkmate in one move?",
    line: ["d1d8"],
    steps: [{
      prompt: "Give check on the back row where the king can't escape.",
      hints: ["Your rook can give check on the back row.", "Rook to d8 — check! Where can the black king run?", "Rook to d8 is check — and the king is trapped by his own pawns. Checkmate!"],
    }],
    win: "Checkmate! You used the back row and his own pawns trapped him. Beautiful!",
  },
  {
    id: "sac1", theme: "Two-move combos", level: 3,
    fen: "r5k1/5ppp/8/4Q3/8/8/8/4R1K1 w",
    intro: "White to move. Your queen can fly to a scary square next to the king. It's a brave two-move trap that ends in checkmate — find move one!",
    line: ["e5e8", "e1e8"],
    steps: [
      { prompt: "Send your queen all the way up to the back row, right next to the king, for a check.",
        hints: ["Your queen on e5 can travel up the e-file.", "Queen to e8 — check! The black rook is forced to take her.", "Queen to e8 — check! It's a sacrifice: the rook MUST take your queen."] },
      { prompt: "Black took your queen — but now your rook swoops in for checkmate!", helper: true,
        hints: ["Your rook on e1 can reach the back row now.", "Rook takes on e8 — is the king trapped?", "Rook takes e8 — checkmate! The king's own pawns block his escape."] },
    ],
    win: "You gave up your queen to win the game — a real sacrifice! Sometimes the biggest piece does the bravest job of all.",
  },
];

/* ───────────────────────── UI ───────────────────────── */

export default function ChessCoach() {
  const [history, setHistory] = useState([{ st: initState(), lastMove: null }]);
  const [moveList, setMoveList] = useState([]); // {san, glyph}
  const [sel, setSel] = useState(null);
  const [legal, setLegal] = useState([]);
  const [coach, setCoach] = useState({
    glyph: "♟", title: "Hi there, champ!",
    text: "I'm your chess coach! Move a piece and I'll tell you what's happening and why. You can tap a chess story below to hear me explain something cool, or pick an opening to learn — we'll do it together, step by step.",
    speak: "Hi! I'm your chess coach. Move a piece and I'll tell you what's happening. Or tap a story to hear something cool about chess!",
  });
  const [voiceOn, setVoiceOn] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [vsCoach, setVsCoach] = useState(true);
  const [levelIdx, setLevelIdx] = useState(2);
  const [thinking, setThinking] = useState(false);
  const [openingIdx, setOpeningIdx] = useState(null); // active guided opening, or null
  const [openingPhase, setOpeningPhase] = useState("demo"); // demo → guided → solo
  const [hintOn, setHintOn] = useState(false); // solo-phase on-demand highlight
  const [better, setBetter] = useState(null); // pending better-move tip {histLen, m, st}
  const [suggest, setSuggest] = useState(null); // glowing suggested move {from, to}
  const [userSide, setUserSide] = useState("w");
  const [plansMode, setPlansMode] = useState(null); // {i, step} during the plans tour
  const [chapterGame, setChapterGame] = useState(null); // opening idx of the third-star game
  const [progress, setProgress] = useState({}); // {openingName: {learned, explored, mastered}}
  const [games, setGames] = useState([]); // finished-game history
  const [screen, setScreen] = useState("home"); // home | puzzles | openings | play
  const [puzzle, setPuzzle] = useState(null); // active puzzle object
  const [puzStep, setPuzStep] = useState(0); // index into the player's moves
  const [puzHint, setPuzHint] = useState(-1); // current rung of the hint ladder (-1 = none)
  const [puzSolved, setPuzSolved] = useState({}); // {puzzleId: true}
  const puzzleRef = useRef(null);
  puzzleRef.current = puzzle;
  // Gamification: coins, lifetime earnings (for rank), owned & equipped cosmetics
  const [coins, setCoins] = useState(0);
  const [earned, setEarned] = useState(0);
  const [owned, setOwned] = useState({ board: ["forest"], piece: ["classic"] });
  const [equipped, setEquipped] = useState({ board: "forest", piece: "classic" });
  const [lastPlayDay, setLastPlayDay] = useState(null);
  const [coinPop, setCoinPop] = useState(null); // {amount, reason} brief reward toast
  const coinsRef = useRef(0); coinsRef.current = coins;
  const earnedRef = useRef(0); earnedRef.current = earned;
  const ownedRef = useRef(owned); ownedRef.current = owned;
  const equippedRef = useRef(equipped); equippedRef.current = equipped;
  const lastPlayRef = useRef(lastPlayDay); lastPlayRef.current = lastPlayDay;
  const levelRef = useRef(levelIdx);
  levelRef.current = levelIdx;
  const userSideRef = useRef(userSide);
  userSideRef.current = userSide;
  // JS-driven responsive layout — guaranteed to work even where <style> or
  // Tailwind responsive variants don't apply.
  const [isWide, setIsWide] = useState(() => (typeof window !== "undefined" ? window.innerWidth >= 880 : false));
  useEffect(() => {
    const onResize = () => setIsWide(window.innerWidth >= 880);
    window.addEventListener("resize", onResize);
    onResize();
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const colStyle = isWide
    ? { display: "flex", flexDirection: "column", gap: "1.1rem", minWidth: 0 }
    : { display: "contents" };
  const soloMistakes = useRef(0);
  const soloRuns = useRef(0);
  const recordedRef = useRef(false);
  const gameLog = useRef({ bang: 0, dub: 0, blund: 0, hang: 0, earlyQueen: 0, rimKnight: 0, castled: false, opening: null });
  const resetLog = (openingName = null) => {
    gameLog.current = { bang: 0, dub: 0, blund: 0, hang: 0, earlyQueen: 0, rimKnight: 0, castled: false, opening: openingName };
    recordedRef.current = false;
  };

  // Persistent storage (best effort — falls back silently to this session only)
  const storageSet = (k, v) => {
    try { window.storage && window.storage.set(k, JSON.stringify(v)); } catch (e) { /* session-only */ }
  };
  useEffect(() => {
    (async () => {
      try {
        const p = await window.storage.get("cc-progress");
        if (p && p.value) setProgress(JSON.parse(p.value));
      } catch (e) { /* no saved progress yet */ }
      try {
        const g = await window.storage.get("cc-games");
        if (g && g.value) setGames(JSON.parse(g.value));
      } catch (e) { /* no saved games yet */ }
      try {
        const s = await window.storage.get("cc-puzzles");
        if (s && s.value) setPuzSolved(JSON.parse(s.value));
      } catch (e) { /* none solved yet */ }
      try {
        const w = await window.storage.get("cc-wallet");
        if (w && w.value) {
          const d = JSON.parse(w.value);
          if (typeof d.coins === "number") setCoins(d.coins);
          if (typeof d.earned === "number") setEarned(d.earned);
          if (d.owned) setOwned({ board: d.owned.board || ["forest"], piece: d.owned.piece || ["classic"] });
          if (d.equipped) setEquipped({ board: d.equipped.board || "forest", piece: d.equipped.piece || "classic" });
          if (d.lastPlayDay) setLastPlayDay(d.lastPlayDay);
        }
      } catch (e) { /* fresh wallet */ }
      try {
        // Clear any previously-saved voice so the best auto-pick (Google US
        // English) always wins. The picker still saves new choices going forward.
        window.storage && window.storage.delete("cc-voice");
      } catch (e) { /* nothing saved */ }
    })();
  }, []);

  const markProgress = (oi, key) => {
    setProgress((p) => {
      const name = OPENINGS[oi].name;
      const cur = { ...(p[name] || {}) };
      if (cur[key]) return p;
      cur[key] = true;
      const np = { ...p, [name]: cur };
      storageSet("cc-progress", np);
      return np;
    });
  };

  const saveWallet = (next) => storageSet("cc-wallet", next);
  // Award coins; lifetime "earned" only ever grows (drives rank). Shows a toast.
  const award = (amount, reason) => {
    if (amount <= 0) return;
    const nc = coinsRef.current + amount;
    const ne = earnedRef.current + amount;
    coinsRef.current = nc; earnedRef.current = ne;
    setCoins(nc); setEarned(ne);
    saveWallet({ coins: nc, earned: ne, owned: ownedRef.current, equipped: equippedRef.current, lastPlayDay: lastPlayRef.current });
    setCoinPop({ amount, reason });
    setTimeout(() => setCoinPop((c) => (c && c.reason === reason ? null : c)), 2600);
  };
  // Daily "first activity" bonus — gentle, never punishes a missed day.
  const maybeDailyBonus = () => {
    const today = new Date().toDateString();
    if (lastPlayRef.current !== today) {
      lastPlayRef.current = today;
      setLastPlayDay(today);
      const nc = coinsRef.current + REWARD.dailyFirst;
      const ne = earnedRef.current + REWARD.dailyFirst;
      coinsRef.current = nc; earnedRef.current = ne;
      setCoins(nc); setEarned(ne);
      saveWallet({ coins: nc, earned: ne, owned: ownedRef.current, equipped: equippedRef.current, lastPlayDay: today });
      setCoinPop({ amount: REWARD.dailyFirst, reason: "Welcome back!" });
      setTimeout(() => setCoinPop(null), 2600);
    }
  };

  const buyCosmetic = (kind, key) => {
    const item = (kind === "board" ? BOARD_THEMES : PIECE_SETS)[key];
    if (!item) return;
    const ownedList = ownedRef.current[kind] || [];
    if (ownedList.includes(key)) { // already owned → just equip
      const ne = { ...equippedRef.current, [kind]: key }; equippedRef.current = ne; setEquipped(ne);
      saveWallet({ coins: coinsRef.current, earned: earnedRef.current, owned: ownedRef.current, equipped: ne, lastPlayDay: lastPlayRef.current });
      return;
    }
    if (coinsRef.current < item.price) return; // not enough coins
    const nc = coinsRef.current - item.price; coinsRef.current = nc; setCoins(nc);
    const no = { ...ownedRef.current, [kind]: [...ownedList, key] }; ownedRef.current = no;
    const neq = { ...equippedRef.current, [kind]: key }; equippedRef.current = neq;
    setOwned(no); setEquipped(neq);
    saveWallet({ coins: nc, earned: earnedRef.current, owned: no, equipped: neq, lastPlayDay: lastPlayRef.current });
  };
  const [gameOver, setGameOver] = useState(false);
  const cur = history[history.length - 1];
  const st = cur.st;
  const voiceRef = useRef(voiceOn);
  voiceRef.current = voiceOn;

  const [voiceList, setVoiceList] = useState([]);
  const [voiceURI, setVoiceURI] = useState(null);
  const voiceURIRef = useRef(null);
  voiceURIRef.current = voiceURI;

  // Score a voice for auto-selection. We want the most natural voice the device
  // has: downloaded Siri / Premium / Enhanced voices rank highest, then the good
  // standard voices. Apple's "novelty" voices (Bad News, Bells, etc.) are slow
  // and silly and must never be picked.
  const NOVELTY = /bad news|good news|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|bahh|deranged|hysterical|pipe organ|fred|junior|kathy|princess|ralph|novelty/;
  const GOOD = /\b(samantha|alex|aria|jenny|ava|emma|allison|zoe|nora|karen|moira|tessa|serena|nicky|evan|tom|daniel)\b/;
  const voiceScore = (v) => {
    const n = (v.name + " " + v.voiceURI).toLowerCase();
    let s = 0;
    if (NOVELTY.test(n)) return -1000; // never auto-pick a silly/slow voice
    // Highest tier: the natural neural voices you can download in iOS Settings.
    if (/siri/.test(n)) s += 600;
    if (/premium/.test(n)) s += 400;
    if (/enhanced/.test(n)) s += 300;
    if (/neural|natural/.test(n)) s += 250; // some platforms label them this way
    // Good standard voices.
    if (/google us english/.test(n)) s += 200;
    if (/samantha/.test(n)) s += 150;
    if (/google uk english female/.test(n)) s += 140;
    if (/google/.test(n)) s += 90;
    if (GOOD.test(n)) s += 60;
    if (/en-us|en_us/.test(n) || v.lang === "en-US") s += 14;
    if (/en-gb/.test(n) || v.lang === "en-GB") s += 8;
    if (v.lang && v.lang.startsWith("en")) s += 6;
    return s;
  };

  const userPickedVoice = useRef(false);

  const refreshVoices = useCallback(() => {
    if (!window.speechSynthesis) return;
    const all = window.speechSynthesis
      .getVoices()
      .filter((v) => v.lang && v.lang.startsWith("en"))
      .filter((v) => !NOVELTY.test((v.name + " " + v.voiceURI).toLowerCase())); // drop silly voices
    if (!all.length) return;
    const ranked = [...all].sort((a, b) => voiceScore(b) - voiceScore(a));
    setVoiceList(ranked);
    // Always lock onto the best voice unless YOU explicitly chose one this session.
    setVoiceURI((cur) => (userPickedVoice.current && cur && ranked.some((v) => v.voiceURI === cur) ? cur : ranked[0].voiceURI));
  }, []);

  const speak = useCallback((text, queue = false) => {
    if (!voiceRef.current || !window.speechSynthesis) return;
    if (!queue) window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const chosen = voices.find((v) => v.voiceURI === voiceURIRef.current);
    if (chosen) u.voice = chosen;
    u.rate = 1;
    u.pitch = 1;
    u.onstart = () => setSpeaking(true);
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(u);
  }, []);

  useEffect(() => {
    if (!window.speechSynthesis) return;
    refreshVoices();
    window.speechSynthesis.onvoiceschanged = refreshVoices; // voices load async on many browsers
    return () => {
      if (window.speechSynthesis) { window.speechSynthesis.onvoiceschanged = null; window.speechSynthesis.cancel(); }
    };
  }, [refreshVoices]);

  const doMove = useCallback((m, baseHistory, queueSpeech = false, override = null) => {
    const hist = baseHistory;
    const prev = hist[hist.length - 1].st;
    const result = applyMove(prev, m);
    const notation = san(prev, m, result);
    const report = analyze(prev, m, result);
    const over = allLegal(result.state).length === 0;
    let shown = report;
    if (!over && override) {
      shown = override;
    } else if (!over && queueSpeech) {
      let desc;
      if (m.castle) desc = m.castle === "K" ? "I castle kingside" : "I castle queenside";
      else if (result.captured) desc = `I take your ${NAME[result.captured.t]} on ${sqName(m.to)}`;
      else desc = `I play my ${NAME[result.piece.t]} to ${sqName(m.to)}`;
      const chk = notation.endsWith("+") ? " Check!" : "";
      const threatMarks = [];
      for (const t of pseudoMoves(result.state, m.to)) {
        const v = result.state.board[t.to];
        if (v && v.c !== result.piece.c && (VAL[v.t] >= 3 || v.t === "k")) threatMarks.push({ from: m.to, to: t.to, k: "a" });
        if (threatMarks.length >= 3) break;
      }
      shown = {
        glyph: "♞\uFE0E",
        title: `Coach plays ${notation}`,
        text: `${desc}.${chk} Your turn! But first, peek: is my move trying to grab anything of yours?${threatMarks.length ? " The red arrows show what my piece is looking at!" : " Always peek before you play."}`,
        speak: `${desc}.${chk} Your turn! Peek first — is my move trying to grab anything of yours?`,
        marks: threatMarks,
      };
    }
    setHistory([...hist, { st: result.state, lastMove: [m.from, m.to] }]);
    setMoveList((ml) => [...ml, { san: notation, glyph: override ? (override.glyph === "!" ? "!" : "·") : report.glyph }]);
    setCoach(shown);
    setGameOver(over);
    setSuggest(null);
    if (!override && prev.turn === userSideRef.current) {
      const g = gameLog.current;
      if (report.glyph === "!") g.bang++;
      else if (report.glyph === "?!") g.dub++;
      else if (report.glyph === "??") g.blund++;
      if (report.cat === "hang") g.hang++;
      if (report.cat === "earlyQueen") g.earlyQueen++;
      if (report.cat === "rimKnight") g.rimKnight++;
      if (m.castle) g.castled = true;
    }
    speak(shown.speak, queueSpeech);
    // For the player's own free-play moves, quietly check whether something
    // clearly better was available, and offer a take-back lesson if so.
    if (!override && !queueSpeech && !over) {
      setTimeout(() => {
        const info = bestMoveInfo(prev, m);
        if (info && info.gap >= 120) {
          setBetter({ histLen: hist.length, m: info.best, st: prev });
          const tip = info.gap >= 300
            ? "Psst — I spotted a MUCH better move for you!"
            : "Psst — there was an even better move hiding!";
          setCoach((c) => ({ ...c, text: `${c.text} ${tip} Tap the glowing "Take back" button and I'll show you.` }));
          speak(`${tip} Tap take back and I'll show you.`, true);
        } else {
          setBetter(null);
        }
      }, 90);
    }
    return { state: result.state, over };
  }, [speak]);

  // True while the speech queue still has feedback to deliver
  const stillTalking = () =>
    voiceRef.current && window.speechSynthesis &&
    (window.speechSynthesis.speaking || window.speechSynthesis.pending);

  // Engine replies for the coach's side — but only after the spoken feedback
  // about the player's move has finished.
  const pendingAI = useRef(false);
  useEffect(() => {
    if (!vsCoach || gameOver || openingIdx !== null || plansMode || st.turn === userSide || pendingAI.current) return;
    pendingAI.current = true;
    const timers = [];
    const started = Date.now();
    const think = () => {
      setThinking(true);
      // brief timeout so the "thinking" state paints before the search blocks
      timers.push(setTimeout(() => {
        const m = engineMove(st, LEVELS[levelRef.current]);
        pendingAI.current = false;
        setThinking(false);
        if (m) doMove(m, history, true);
      }, 60));
    };
    const tick = () => {
      // poll until the coach has finished talking (15s safety cap)
      if (stillTalking() && Date.now() - started < 15000) timers.push(setTimeout(tick, 300));
      else timers.push(setTimeout(think, 450));
    };
    timers.push(setTimeout(tick, voiceRef.current ? 700 : 400));
    return () => {
      timers.forEach(clearTimeout);
      pendingAI.current = false;
      setThinking(false);
    };
  }, [st, vsCoach, gameOver, openingIdx, userSide, history, doMove]);

  // Opening trainer: the coach plays book moves — both sides during the demo
  // phase, only its own side afterwards — always waiting for speech to finish.
  const pendingBook = useRef(false);
  useEffect(() => {
    if (openingIdx === null || gameOver || pendingBook.current) return;
    const opening = OPENINGS[openingIdx];
    const step = moveList.length;
    if (step >= opening.line.length) return;
    const isDemo = openingPhase === "demo";
    if (!isDemo && st.turn === userSide) return;
    pendingBook.current = true;
    const timers = [];
    const started = Date.now();
    const play = () => {
      pendingBook.current = false;
      const book = opening.line[step];
      const m = allLegal(st).find((x) => x.from === book.from && x.to === book.to);
      if (!m) return;
      const piece = st.board[book.from];
      const mover = st.turn === "w" ? "White" : "Black";
      const verbal = m.castle
        ? `${mover} castles`
        : `${NAME[piece.t]} ${st.board[m.to] || m.isEP ? "takes on" : "to"} ${sqName(m.to)}`;
      if (openingPhase === "solo") {
        // Minimal guidance: just announce the move
        doMove(m, history, true, {
          glyph: "·",
          title: `${mover} plays ${book.san}`,
          text: "Your turn! What comes next in the story? Hint and Show me are right there if you need them.",
          speak: `${verbal}.`,
          marks: book.marks,
        });
      } else {
        doMove(m, history, true, {
          glyph: "·",
          title: `${opening.name} — ${mover} plays ${book.san}`,
          text: book.note,
          speak: book.note,
          marks: book.marks,
        });
      }
    };
    const tick = () => {
      if (stillTalking() && Date.now() - started < 20000) timers.push(setTimeout(tick, 300));
      else timers.push(setTimeout(play, isDemo ? 700 : 500));
    };
    timers.push(setTimeout(tick, voiceRef.current ? 700 : 500));
    return () => { timers.forEach(clearTimeout); pendingBook.current = false; };
  }, [openingIdx, openingPhase, moveList, st, userSide, gameOver, history, doMove]);

  // Opening trainer: end of line → advance to the next learning phase
  const restartLine = () => {
    setHistory([{ st: initState(), lastMove: null }]);
    setMoveList([]); setSel(null); setLegal([]); setGameOver(false); setHintOn(false);
    setBetter(null); setSuggest(null);
    recordedRef.current = false;
  };
  useEffect(() => {
    if (openingIdx === null) return;
    const opening = OPENINGS[openingIdx];
    if (moveList.length < opening.line.length) return;
    if (openingPhase === "demo") {
      restartLine();
      setOpeningPhase("guided");
      const text = "That's the whole story! Did you see how both teams woke up their pieces and grabbed the middle? Now YOU try. I'll make the right squares glow — move the glowing piece, and I'll tell you why it works.";
      setCoach({ glyph: "✦", title: `${opening.name} — now you try!`, text, speak: text });
      speak(text, true);
    } else if (openingPhase === "guided") {
      restartLine();
      setOpeningPhase("solo");
      soloMistakes.current = 0;
      const text = "You did it! One more time — but now from your memory, with no glowing squares. I'll stay quiet so you can think. If you get stuck, tap Hint for a clue, or Show me and I'll point.";
      setCoach({ glyph: "✦", title: `${opening.name} — from memory!`, text, speak: text });
      speak(text, true);
    } else {
      if (soloMistakes.current > 2 && soloRuns.current < 1) {
        soloRuns.current += 1;
        soloMistakes.current = 0;
        restartLine();
        const text = "SO close! Let's play the memory game one more time to really lock it in. You've got this!";
        setCoach({ glyph: "✦", title: `${opening.name} — one more try!`, text, speak: text });
        speak(text, true);
      } else {
        setOpeningIdx(null);
        markProgress(openingIdx, "learned"); award(REWARD.openingStar, "You earned a star!");
        const text = `${opening.outro} And guess what — you earned your FIRST star! ⭐ When you're ready, tap "Plans!" on your journey card to discover the secret middle-game plans.`;
        setCoach({ glyph: "★", title: `${opening.name} — first star! ⭐`, text, speak: text });
        speak(text, true);
      }
    }
  }, [moveList, openingIdx, openingPhase, speak]);

  // Build the position at the end of an opening's main line
  const lineFinal = (oi) => {
    const o = OPENINGS[oi];
    let s = initState();
    const ml = [];
    for (const bm of o.line) {
      const m2 = allLegal(s).find((x) => x.from === bm.from && x.to === bm.to);
      const r = applyMove(s, m2);
      ml.push({ san: san(s, m2, r), glyph: "·" });
      s = r.state;
    }
    return { st: s, ml };
  };

  const setupFromLine = (oi) => {
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    const { st: fs, ml } = lineFinal(oi);
    setHistory([{ st: fs, lastMove: null }]);
    setMoveList(ml);
    setSel(null); setLegal([]); setGameOver(false); setThinking(false);
    setBetter(null); setSuggest(null); setHintOn(false);
    setOpeningIdx(null);
    setUserSide(OPENINGS[oi].side);
    setVsCoach(true);
  };

  const startPlans = (oi) => {
    setupFromLine(oi);
    setChapterGame(null);
    setPlansMode({ i: oi, step: 0 });
    resetLog(OPENINGS[oi].name);
    const text = `Time for the secret plans! Here's the position the ${OPENINGS[oi].name} gives us. Great players know what to do NEXT — let me show you the three big ideas. Just watch the arrows!`;
    setCoach({ glyph: "✦", title: `${OPENINGS[oi].name} — secret plans!`, text, speak: text });
    speak(text);
  };

  const startChapterGame = (oi) => {
    setupFromLine(oi);
    setPlansMode(null);
    setChapterGame(oi);
    resetLog(OPENINGS[oi].name);
    const text = `Game time! We start right where the ${OPENINGS[oi].name} ends. Try to use the secret plans — I'll play the other side. Win or learn, you're going for your third star!`;
    setCoach({ glyph: "♟", title: `${OPENINGS[oi].name} — the big game!`, text, speak: text });
    speak(text);
  };

  // Plans tour: narrate each plan with arrows, waiting for speech in between
  const pendingPlan = useRef(false);
  useEffect(() => {
    if (!plansMode || pendingPlan.current) return;
    pendingPlan.current = true;
    const timers = [];
    const started = Date.now();
    const show = () => {
      pendingPlan.current = false;
      const o = OPENINGS[plansMode.i];
      const plans = PLANS[o.name] || [];
      if (plansMode.step >= plans.length) {
        markProgress(plansMode.i, "explored"); award(REWARD.openingStar, "You earned a star!");
        setPlansMode(null);
        setChapterGame(plansMode.i);
        recordedRef.current = false;
        const text = `Those are the secret plans — and that's your SECOND star! ⭐ Now the real adventure: play the game from right here and try to use them. I'll play the other side!`;
        setCoach({ glyph: "★", title: `${o.name} — second star! ⭐`, text, speak: text });
        speak(text, true);
        return;
      }
      const p = plans[plansMode.step];
      setCoach({
        glyph: `${plansMode.step + 1}`,
        title: `${o.name} plans — idea ${plansMode.step + 1} of ${plans.length}`,
        text: p.text, speak: p.text, marks: p.marks,
      });
      speak(p.text, true);
      setPlansMode((pm) => (pm ? { ...pm, step: pm.step + 1 } : pm));
    };
    const tick = () => {
      if (stillTalking() && Date.now() - started < 25000) timers.push(setTimeout(tick, 300));
      else timers.push(setTimeout(show, 650));
    };
    timers.push(setTimeout(tick, 650));
    return () => { timers.forEach(clearTimeout); pendingPlan.current = false; };
  }, [plansMode, speak]);

  const skipPlans = () => {
    if (!plansMode) return;
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    setPlansMode((pm) => (pm ? { ...pm, step: (PLANS[OPENINGS[pm.i].name] || []).length } : pm));
  };

  const exitPlans = () => {
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    setPlansMode(null);
    const text = "Okay! We can look at the secret plans another time. Keep playing from here if you like!";
    setCoach({ glyph: "♟", title: "Plans paused", text, speak: text });
    speak(text);
  };

  // Chapter game: third star when the game ends (or he steers deep into the middle game)
  useEffect(() => {
    if (chapterGame === null) return;
    if (!gameOver && moveList.length < 30) return;
    const oi = chapterGame;
    const o = OPENINGS[oi];
    setChapterGame(null);
    markProgress(oi, "mastered"); award(REWARD.openingStar, "You earned a star!");
    const pos = JOURNEY.indexOf(oi);
    const nextOi = pos >= 0 && pos + 1 < JOURNEY.length ? JOURNEY[pos + 1] : null;
    const base = gameOver
      ? `What a game! That's your THIRD star for the ${o.name}! ⭐⭐⭐`
      : `Look at you steering the middle game all by yourself! That's your THIRD star for the ${o.name}! ⭐⭐⭐`;
    const unlock = nextOi !== null && !(progress[OPENINGS[nextOi].name] || {}).mastered
      ? ` And a brand new adventure is unlocked on your journey: the ${OPENINGS[nextOi].name}!`
      : "";
    const text = base + unlock + (gameOver ? "" : " Keep playing this game if you like!");
    setCoach((c) => ({ ...c, text: `${c.text} ${text}` }));
    speak(text, true);
  }, [gameOver, moveList, chapterGame, progress, speak]);

  // Record finished games into history
  useEffect(() => {
    if (!gameOver || recordedRef.current) return;
    if (moveList.length < 6 || openingIdx !== null || plansMode || puzzle) return;
    recordedRef.current = true;
    const mate = attacked(st.board, findKing(st.board, st.turn), st.turn === "w" ? "b" : "w");
    const winner = mate ? (st.turn === "w" ? "b" : "w") : null;
    const g = gameLog.current;
    const entry = {
      date: Date.now(),
      result: winner === null ? "draw" : winner === userSide ? "win" : "loss",
      side: userSide,
      plies: moveList.length,
      opening: g.opening,
      level: vsCoach ? LEVELS[levelIdx].elo : null,
      bang: g.bang, dub: g.dub, blund: g.blund,
      hang: g.hang, earlyQueen: g.earlyQueen, rimKnight: g.rimKnight,
      castled: g.castled,
      moves: moveList.map((x) => x.san).slice(0, 200),
    };
    setGames((gs) => {
      const ng = [...gs, entry].slice(-60);
      storageSet("cc-games", ng);
      return ng;
    });
    // Reward effort: coins for finishing, win bonus, and a good-habits bonus.
    const won = entry.result === "win";
    let total = REWARD.gameFinish + (won ? REWARD.gameWin : 0);
    if (g.castled && g.blund === 0) total += REWARD.goodHabit;
    award(total, won ? "You won! 🎉" : "Good game!");
  }, [gameOver, moveList, st, userSide, openingIdx, plansMode]);

  const onSquare = (i) => {
    if (gameOver) return;
    if (plansMode) return; // sit back during the plans tour
    // Puzzle mode: check the move against the puzzle's solution line
    if (puzzle) {
      const p2 = st.board[i];
      if (sel !== null) {
        const m = legal.find((x) => x.to === i);
        if (m) {
          setSel(null); setLegal([]);
          handlePuzzleMove(m);
          return;
        }
      }
      if (p2 && p2.c === st.turn) { setSel(i); setLegal(legalMoves(st, i)); }
      else { setSel(null); setLegal([]); }
      return;
    }
    if (openingIdx !== null && openingPhase === "demo") return; // sit back and watch
    if ((vsCoach || openingIdx !== null) && st.turn !== userSide) return;
    const p = st.board[i];
    if (sel !== null) {
      const m = legal.find((x) => x.to === i);
      if (m) {
        setSel(null); setLegal([]);
        if (openingIdx !== null) {
          const opening = OPENINGS[openingIdx];
          const book = opening.line[moveList.length];
          if (book && m.from === book.from && m.to === book.to) {
            setHintOn(false);
            if (openingPhase === "solo") {
              const confirms = ["You remembered!", "That's it!", "Yes! Great memory!", "Perfect!"];
              const c = confirms[Math.floor(Math.random() * confirms.length)];
              doMove(m, history, false, { glyph: "!", title: `${book.san} ✓`, text: c, speak: c });
            } else {
              doMove(m, history, false, {
                glyph: "!",
                title: `${opening.name} — ${book.san}`,
                text: book.note,
                speak: `${book.san}. ${book.note}`,
                marks: book.marks,
              });
            }
          } else if (book) {
            const piece = st.board[book.from];
            const correction = openingPhase === "solo"
              ? {
                  glyph: "✎",
                  title: "Hmm, not quite!",
                  text: "Can you remember what comes next in the story? Think about the plan! If you're stuck, tap Hint for a clue, or Show me.",
                  speak: "Hmm, not quite! Can you remember what comes next? Tap Hint if you want a clue.",
                }
              : {
                  glyph: "✎",
                  title: "Oops, not that one!",
                  text: `Good try! But the ${opening.name} has a special move here. Look for the glowing squares — it's your ${NAME[piece.t]}. Try again, or tap "Show me" and I'll do it.`,
                  speak: `Oops, not that one! Look for the glowing squares — it's your ${NAME[piece.t]}. Try again!`,
                };
            if (openingPhase === "solo") soloMistakes.current += 1;
            setCoach(correction);
            speak(correction.speak);
          }
          return;
        }
        doMove(m, history);
        return;
      }
    }
    if (p && p.c === st.turn) {
      setSel(i);
      setLegal(legalMoves(st, i));
    } else {
      setSel(null); setLegal([]);
    }
  };

  // ---- Puzzles ----
  const startPuzzle = (pz) => {
    maybeDailyBonus();
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    const fs = fromFEN(pz.fen);
    setHistory([{ st: fs, lastMove: null }]);
    setMoveList([]); setSel(null); setLegal([]); setGameOver(false);
    setBetter(null); setSuggest(null); setPlansMode(null); setChapterGame(null);
    setOpeningIdx(null); setVsCoach(false);
    setPuzzle(pz); setPuzStep(0); setPuzHint(-1);
    setUserSide(fs.turn);
    setCoach({ glyph: "🧩", title: pz.theme, text: pz.intro, speak: pz.intro });
    speak(pz.intro);
  };

  const nextPuzzle = () => {
    const list = puzzleList;
    const idx = list.findIndex((p) => p.id === puzzle?.id);
    const next = list[idx + 1];
    if (next) startPuzzle(next);
    else {
      setPuzzle(null);
      const text = "You finished all the puzzles in this set — amazing work! Pick another set, or go play a game to use your new tricks.";
      setCoach({ glyph: "🏆", title: "All done!", text, speak: text });
      speak(text);
    }
  };

  const handlePuzzleMove = (m) => {
    const pz = puzzleRef.current;
    const want = pmv(pz.line[puzStep]);
    if (m.from === want.from && m.to === want.to) {
      // correct move
      setPuzHint(-1);
      const res = applyMove(history[history.length - 1].st, m);
      const isLastStep = puzStep >= pz.line.length - 1;
      let newHist = [...history, { st: res.state, lastMove: [m.from, m.to] }];
      let newMoves = [...moveList, { san: san(history[history.length - 1].st, m, res), glyph: "!" }];
      if (isLastStep) {
        setHistory(newHist); setMoveList(newMoves);
        setGameOver(true);
        setCoach({ glyph: "⭐", title: "You solved it!", text: pz.win, speak: pz.win });
        speak(pz.win);
        const firstTime = !puzSolved[pz.id];
        setPuzSolved((s) => { const ns = { ...s, [pz.id]: true }; storageSet("cc-puzzles", ns); return ns; });
        if (firstTime) {
          const noHint = puzHint === -1;
          award(REWARD.puzzleSolve + (noHint ? REWARD.puzzleNoHint : 0), noHint ? "Solved with no hints!" : "Puzzle solved!");
        }
      } else {
        // play opponent's reply: if it's forced (only one legal move) use it;
        // otherwise let the engine pick the best. Puzzles are built so the reply
        // is forced, keeping the next expected player move valid.
        const replies = allLegal(res.state);
        const reply = replies.length === 1 ? replies[0] : engineMove(res.state, { time: 300, maxDepth: 4, noise: 0 });
        const res2 = applyMove(res.state, reply);
        newHist = [...newHist, { st: res2.state, lastMove: [reply.from, reply.to] }];
        newMoves = [...newMoves, { san: san(res.state, reply, res2), glyph: "·" }];
        setHistory(newHist); setMoveList(newMoves);
        const nextStep = puzStep + 1;
        setPuzStep(nextStep);
        const step = pz.steps[nextStep];
        const good = ["Great move!", "Yes!", "Perfect!", "You got it!"][Math.floor(Math.random() * 4)];
        const text = `${good} ${step.prompt}`;
        setCoach({ glyph: "🧩", title: pz.theme, text, speak: text });
        speak(text);
      }
    } else {
      // wrong move — gentle retry, escalate hint automatically a little
      const step = pz.steps[puzStep];
      const text = "Hmm, not that one — but keep thinking! Look for the move that does the most. Tap Hint if you'd like a clue.";
      setCoach({ glyph: "✎", title: "Try again!", text, speak: text });
      speak(text);
    }
  };

  const puzzleHint = () => {
    const pz = puzzleRef.current;
    if (!pz) return;
    const step = pz.steps[puzStep];
    const rung = Math.min(puzHint + 1, step.hints.length - 1);
    setPuzHint(rung);
    const isLast = rung === step.hints.length - 1;
    setCoach({
      glyph: "✎",
      title: isLast ? "Here's the answer" : `Clue ${rung + 1}`,
      text: step.hints[rung],
      speak: step.hints[rung],
    });
    speak(step.hints[rung]);
  };

  const exitPuzzle = () => {
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    setPuzzle(null); setPuzStep(0); setPuzHint(-1); setGameOver(false);
    setScreen("home");
  };

  const freshGame = () => {
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    setHistory([{ st: initState(), lastMove: null }]);
    setMoveList([]); setSel(null); setLegal([]); setGameOver(false);
    setThinking(false);
    setBetter(null); setSuggest(null);
    setPlansMode(null); setChapterGame(null);
    setPuzzle(null); setPuzStep(0); setPuzHint(-1);
    resetLog(null);
  };

  const startOpening = (i) => {
    maybeDailyBonus();
    freshGame();
    const o = OPENINGS[i];
    setOpeningIdx(i);
    setOpeningPhase("demo");
    setHintOn(false);
    soloMistakes.current = 0;
    soloRuns.current = 0;
    setUserSide(o.side);
    setVsCoach(true);
    const text = `${o.intro} First, just watch! I'll move the pieces for BOTH teams and tell you the story. Then it's your turn.`;
    setCoach({ glyph: "✦", title: `${o.name} — watch first!`, text, speak: text });
    speak(text);
  };

  const skipDemo = () => {
    if (openingIdx === null || openingPhase !== "demo") return;
    restartLine();
    setOpeningPhase("guided");
    const text = "Okay, straight to playing! I'll make the right squares glow. Move the glowing piece and I'll tell you why it's a great move.";
    setCoach({ glyph: "✦", title: `${OPENINGS[openingIdx].name} — guided practice`, text, speak: text });
    speak(text);
  };

  const giveHint = () => {
    if (openingIdx === null || st.turn !== userSide) return;
    const opening = OPENINGS[openingIdx];
    const book = opening.line[moveList.length];
    if (!book) return;
    setHintOn(true);
    const piece = st.board[book.from];
    const text = `Here's a clue: it's your ${NAME[piece.t]}! I made the squares glow and drew a little arrow. Before you move it, can you remember why this move is good?`;
    setCoach({ glyph: "✎", title: "A little clue", text, speak: text, marks: [{ from: book.from, to: book.to, k: "i" }] });
    speak(text);
  };

  const showMe = () => {
    if (openingIdx === null || st.turn !== userSide) return;
    const opening = OPENINGS[openingIdx];
    const book = opening.line[moveList.length];
    if (!book) return;
    if (openingPhase === "solo") soloMistakes.current += 1;
    const m = allLegal(st).find((x) => x.from === book.from && x.to === book.to);
    if (m) {
      setSel(null); setLegal([]); setHintOn(false);
      doMove(m, history, false, {
        glyph: "·",
        title: `${opening.name} — ${book.san}`,
        text: book.note,
        speak: `Here it is — ${book.san}. ${book.note}`,
        marks: book.marks,
      });
    }
  };

  const exitOpening = () => {
    setOpeningIdx(null);
    setHintOn(false);
    setBetter(null); setSuggest(null);
    const card = {
      glyph: "♟", title: "Free play!",
      text: "Okay, practice is done! Keep playing from here — I'll watch your moves and cheer you on.",
      speak: "Okay, practice is done! Keep playing from here and I'll cheer you on.",
    };
    setCoach(card);
    speak(card.speak);
  };

  const explainBetter = (info) => {
    const { m: bm, st: pst } = info;
    const res = applyMove(pst, bm);
    const piece = pst.board[bm.from];
    const notation = san(pst, bm, res);
    const enemy = piece.c === "w" ? "b" : "w";
    const b2 = res.state.board;
    const over = allLegal(res.state).length === 0;
    const givesCheck = attacked(b2, findKing(b2, enemy), piece.c);
    const reasons = [];
    const marks = [{ from: bm.from, to: bm.to, k: "i" }];
    if (over && givesCheck) {
      reasons.push("it's CHECKMATE — the king gets trapped right away!");
      const ks = findKing(b2, enemy);
      marks.push({ from: bm.to, to: ks, k: "a" });
    } else {
      if (res.captured) reasons.push(`it gobbles up their ${NAME[res.captured.t]}`);
      if (givesCheck) {
        const ks = findKing(b2, enemy);
        marks.push({ from: bm.to, to: ks, k: "a" });
        reasons.push("it's check, so they have to stop everything and fix it");
      }
      const targets = [];
      for (const t of pseudoMoves(res.state, bm.to)) {
        const v = b2[t.to];
        if (v && v.c === enemy && v.t !== "k" && VAL[v.t] >= 3) {
          const defended = attackers(b2, t.to, enemy).length > 0;
          if (!defended || VAL[v.t] > VAL[b2[bm.to].t]) targets.push(t.to);
        }
      }
      for (const s of targets.slice(0, 2)) marks.push({ from: bm.to, to: s, k: "a" });
      if (targets.length >= 2) reasons.push("it attacks TWO things at once — a fork! They can only save one");
      else if (targets.length === 1) reasons.push(`it attacks their ${NAME[b2[targets[0]].t]} — see the red arrow`);
      if (bm.castle) reasons.push("it tucks your king into his safe little house");
      if (bm.promo) reasons.push("your little pawn turns into a QUEEN");
      if (attacked(pst.board, bm.from, enemy) && !reasons.length)
        reasons.push(`your ${NAME[piece.t]} was in danger over there — this jumps it somewhere safer and stronger`);
      if (!reasons.length)
        reasons.push(`it puts your ${NAME[piece.t]} on a stronger square where it helps your whole team more`);
    }
    const text = `Here's the better move: ${NAME[piece.t]} to ${sqName(bm.to)} — that's ${notation}. Why is it better? Because ${reasons.join(", and ")}. I made the squares glow — you can try it now!`;
    setCoach({ glyph: "★", title: "The better move", text, speak: text, marks });
    speak(text);
    setSuggest({ from: bm.from, to: bm.to });
    setBetter(null);
  };

  const undo = () => {
    if (history.length < 2) return;
    window.speechSynthesis && window.speechSynthesis.cancel();
    setSpeaking(false);
    // A better-move tip is pending: rewind to just before that move and teach it
    if (better && history.length > better.histLen && openingIdx === null) {
      const hl = better.histLen;
      setHistory((h) => h.slice(0, hl));
      setMoveList((ml) => ml.slice(0, hl - 1));
      setSel(null); setLegal([]); setGameOver(false);
      explainBetter(better);
      return;
    }
    const opponentMoves = vsCoach || openingIdx !== null;
    const steps = opponentMoves && history.length > 2 && st.turn === userSide ? 2 : 1;
    setHistory((h) => h.slice(0, h.length - steps));
    setMoveList((ml) => ml.slice(0, ml.length - steps));
    setSel(null); setLegal([]); setGameOver(false);
    setBetter(null); setSuggest(null);
    setCoach({ glyph: "↺", title: "Let's rewind!", text: "No problem — going back is how we learn! Take your time and think: why didn't that move work? Figuring that out makes you stronger.", speak: "" });
  };

  const reset = () => {
    freshGame();
    setOpeningIdx(null);
    setUserSide("w");
    setCoach({ glyph: "♟", title: "Fresh board!", text: "New game! Remember your three jobs: pawn in the middle, wake up your pieces, hide your king in his house.", speak: "New game! Pawn in the middle, wake up your pieces, hide your king." });
    speak("New game! Remember: pawn in the middle, wake up your pieces, and hide your king in his house.");
  };

  const showConcept = (c) => {
    setCoach({ glyph: "✦", title: c.name, text: c.text, speak: c.text });
    speak(c.text);
  };

  const report = useMemo(() => {
    if (!games.length) return null;
    const wins = games.filter((g) => g.result === "win").length;
    const draws = games.filter((g) => g.result === "draw").length;
    const losses = games.length - wins - draws;
    const avg = (arr, k) => (arr.length ? arr.reduce((s, g) => s + (g[k] || 0), 0) / arr.length : null);
    const recent = games.slice(-3);
    const older = games.slice(0, -3);
    const rB = avg(recent, "blund");
    const oB = avg(older, "blund");
    const castledRate = games.filter((g) => g.castled).length / games.length;
    const bangAvg = avg(games, "bang");
    const lines = [];
    if (oB !== null && rB !== null && rB < oB - 0.3)
      lines.push(`Your oopsies are going DOWN — about ${oB.toFixed(1)} per game before, ${rB.toFixed(1)} now. That's real learning!`);
    if (castledRate >= 0.6) lines.push("You almost always tuck your king into his house early — that's a superpower!");
    else if (games.length >= 3) lines.push("Treasure to find: castle your king early, almost every game!");
    const sums = {
      hang: games.reduce((s, g) => s + (g.hang || 0), 0),
      earlyQueen: games.reduce((s, g) => s + (g.earlyQueen || 0), 0),
      rimKnight: games.reduce((s, g) => s + (g.rimKnight || 0), 0),
    };
    const worst = Object.entries(sums).sort((a, b) => b[1] - a[1])[0];
    if (worst && worst[1] >= 2)
      lines.push({
        hang: "Biggest thing to practice: peek before you land! Most oopsies were pieces getting gobbled.",
        earlyQueen: "Practice idea: keep the queen home a little longer at the start.",
        rimKnight: "Practice idea: knights love the middle — keep them off the edges!",
      }[worst[0]]);
    if (bangAvg !== null && bangAvg >= 1.5) lines.push("You find strong moves a lot — the coach is impressed!");
    return { total: games.length, wins, losses, draws, lines: lines.slice(0, 3) };
  }, [games]);

  const inCheckNow = attacked(st.board, findKing(st.board, st.turn), st.turn === "w" ? "b" : "w");
  const activeOpening = openingIdx !== null ? OPENINGS[openingIdx] : null;
  const status = puzzle
    ? (gameOver ? "Solved! ⭐" : `Puzzle: ${puzzle.theme}${puzzle.line.length > 1 ? ` · move ${puzStep + 1} of ${puzzle.line.length}` : ""}`)
    : gameOver
    ? (inCheckNow ? `Checkmate — ${st.turn === "w" ? "Black" : "White"} wins` : "Stalemate — draw")
    : plansMode
    ? `${OPENINGS[plansMode.i].name} — secret plans!`
    : activeOpening
    ? (openingPhase === "demo"
        ? `${activeOpening.name} — watch the line unfold`
        : st.turn === userSide
        ? `${activeOpening.name} — your move${openingPhase === "guided" ? " (highlighted)" : " — from memory"}`
        : `${activeOpening.name} — coach replies…`)
    : thinking || (vsCoach && st.turn !== userSide)
    ? `Coach is thinking… (${LEVELS[levelIdx].elo})`
    : `${st.turn === "w" ? "White" : "Black"} to move${inCheckNow ? " · check!" : ""}`;

  const flipped = userSide === "b";
  const theme = BOARD_THEMES[equipped.board] || BOARD_THEMES.forest;
  const pieceSet = PIECE_SETS[equipped.piece] || PIECE_SETS.classic;
  const rank = rankFor(earned);
  const nextR = nextRank(earned);

  // Parent dashboard analytics, derived from saved games + puzzle progress.
  const insights = useMemo(() => {
    const total = games.length;
    const solvedCount = Object.values(puzSolved).filter(Boolean).length;
    if (!total) return { total: 0, solvedCount, puzzleTotal: PUZZLES.length };
    const wins = games.filter((g) => g.result === "win").length;
    const losses = games.filter((g) => g.result === "loss").length;
    const draws = total - wins - losses;
    // Estimated rating: blend of opponent levels faced and results, smoothed.
    // Anchor near a beginner baseline and nudge by win/loss vs the level played.
    let est = 400, n = 0;
    for (const g of games) {
      const lvl = g.level || 800;
      // facing a level and winning suggests you're near/above it; losing, below.
      const r = g.result === "win" ? 1 : g.result === "loss" ? 0 : 0.5;
      est += (lvl - 250) * 0.04 + (r - 0.5) * 120; n++;
    }
    const estElo = Math.max(250, Math.round((est / Math.max(1, n + 1)) / 5) * 5);
    // Habit metrics
    const castledRate = games.filter((g) => g.castled).length / total;
    const avg = (k) => games.reduce((s, g) => s + (g[k] || 0), 0) / total;
    const recent = games.slice(-5), older = games.slice(0, -5);
    const ra = (arr, k) => (arr.length ? arr.reduce((s, g) => s + (g[k] || 0), 0) / arr.length : null);
    const blundTrend = older.length ? (ra(older, "blund") - ra(recent, "blund")) : null;
    const mistakeTotals = {
      "Hanging pieces (leaving pieces unprotected)": games.reduce((s, g) => s + (g.hang || 0), 0),
      "Bringing the queen out too early": games.reduce((s, g) => s + (g.earlyQueen || 0), 0),
      "Knights on the edge of the board": games.reduce((s, g) => s + (g.rimKnight || 0), 0),
    };
    const weaknesses = Object.entries(mistakeTotals).filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1]);
    const strengths = [];
    if (castledRate >= 0.6) strengths.push("Castles early to keep the king safe");
    if (avg("bang") >= 1.2) strengths.push("Finds strong moves often");
    if (solvedCount >= 3) strengths.push(`Solving tactics puzzles (${solvedCount} done)`);
    if (blundTrend !== null && blundTrend > 0.3) strengths.push("Making fewer mistakes than before");
    // theme mastery from openings
    const stars = Object.values(progress).reduce((s, p) => s + (p.learned?1:0)+(p.explored?1:0)+(p.mastered?1:0), 0);
    return {
      total, wins, losses, draws, estElo, castledRate,
      avgBlund: avg("blund"), avgBang: avg("bang"),
      blundTrend, weaknesses, strengths, solvedCount, puzzleTotal: PUZZLES.length,
      openingStars: stars, openingMax: OPENINGS.length * 3,
      lastPlayed: games[games.length - 1]?.date,
    };
  }, [games, puzSolved, progress]);
  const bookTarget =
    activeOpening && !gameOver && st.turn === userSide && openingPhase !== "demo" &&
    (openingPhase === "guided" || hintOn)
      ? activeOpening.line[moveList.length] || null
      : null;

  // Puzzles grouped by theme, for the puzzle screen
  const PUZZLE_SETS = useMemo(() => {
    const m = {};
    for (const p of PUZZLES) { (m[p.theme] = m[p.theme] || []).push(p); }
    return Object.entries(m).map(([theme, items]) => ({ theme, items: items.sort((a, b) => a.level - b.level) }));
  }, []);
  const puzzleList = useMemo(() => (puzzle ? (PUZZLE_SETS.find((s) => s.theme === puzzle.theme)?.items || []) : []), [puzzle, PUZZLE_SETS]);

  // When the player has revealed the last hint (the answer), glow the move.
  const puzzleAnswer =
    puzzle && !gameOver && puzzle.steps[puzStep] && puzHint === puzzle.steps[puzStep].hints.length - 1
      ? pmv(puzzle.line[puzStep])
      : null;

  const glowMove = bookTarget || suggest || puzzleAnswer;
  const displayMarks = [...(coach.marks || [])];
  if (bookTarget) displayMarks.push({ from: bookTarget.from, to: bookTarget.to, k: "i" });
  if (puzzleAnswer) displayMarks.push({ from: puzzleAnswer.from, to: puzzleAnswer.to, k: "i" });
  const arrowCenter = (i) => {
    const pos = flipped ? 63 - i : i;
    return [(pos % 8) + 0.5, Math.floor(pos / 8) + 0.5];
  };

  const lastSet = new Set(cur.lastMove || []);
  const legalSet = new Set(legal.map((m) => m.to));

  const glyphColor = (g) =>
    g === "??" ? "#E06656" : g === "?!" ? "#E0A458" : g === "!" || g === "#" ? "#8FCB7A" : "#C9BC93";

  const dotColor = gameOver ? "#E06656" : thinking || (vsCoach && st.turn === "b") ? "#E3B964" : "#8FCB7A";

  return (
    <div className="min-h-screen w-full relative" style={{ background: "#0C0F0D", fontFamily: "'Inter', sans-serif", color: "#F2F1EC" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap');
        .sq-btn:focus-visible { outline: 3px solid #E3B964; outline-offset: -3px; z-index: 2; }
        .card { background: linear-gradient(180deg, rgba(255,255,255,0.045), rgba(255,255,255,0.018)); border: 1px solid rgba(255,255,255,0.07); border-radius: 20px; }
        .ghost-btn { border: 1px solid rgba(255,255,255,0.1); color: #B7C0B8; border-radius: 10px; transition: border-color .15s ease, color .15s ease, background .15s ease; }
        .ghost-btn:hover { border-color: rgba(227,185,100,.6); color: #F2F1EC; }
        .ghost-btn:disabled { opacity: .45; cursor: default; }
        .ghost-btn:disabled:hover { border-color: rgba(255,255,255,0.1); color: #B7C0B8; }
        .chip { border: 1px solid rgba(255,255,255,0.1); color: #C7CEC6; transition: all .15s ease; }
        .chip:hover { border-color: rgba(227,185,100,.65); color: #F2F1EC; background: rgba(227,185,100,.08); }
        @keyframes dot-pulse { 0%,100% { opacity:1; transform:scale(1) } 50% { opacity:.45; transform:scale(.82) } }
        .pulsing { animation: dot-pulse 1.3s ease-in-out infinite; }
        @keyframes eq { 0%,100% { transform: scaleY(.35) } 50% { transform: scaleY(1) } }
        .eq span { display:inline-block; width:3px; border-radius:2px; background:#E3B964; height:14px; transform-origin:bottom; animation: eq 1s ease-in-out infinite; }
        .eq span:nth-child(2){ animation-delay:.18s } .eq span:nth-child(3){ animation-delay:.36s }
        @keyframes rise { from { opacity:0; transform: translateY(6px) } to { opacity:1; transform:none } }
        .rise { animation: rise .35s ease both; }
        @keyframes hintPulse { 0%,100% { box-shadow: inset 0 0 0 3.5px rgba(227,185,100,.95) } 50% { box-shadow: inset 0 0 0 3.5px rgba(227,185,100,.3) } }
        .hint-sq { animation: hintPulse 1.4s ease-in-out infinite; border-radius: 3px; }
        @media (prefers-reduced-motion: reduce) { .pulsing, .eq span, .rise { animation: none } .hint-sq { animation: none; box-shadow: inset 0 0 0 3.5px rgba(227,185,100,.85) } }
        /* Responsive layout (plain CSS so it works without a Tailwind compiler).
           Mobile: one ordered column — board, coach feedback, journey, the rest.
           Desktop (≥880px): two real columns. The board itself is hard-capped
           so it never balloons on large screens. */
        .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; align-items: start; }
        .col { display: contents; }
        .board-wrap { width: 100%; max-width: 560px; margin: 0 auto; }
        @media (min-width: 880px) {
          .layout { grid-template-columns: minmax(0, 1.05fr) minmax(320px, 0.95fr); gap: 1.25rem; }
          .col { display: flex; flex-direction: column; gap: 1.1rem; min-width: 0; }
        }
      `}</style>

      {/* ambient glow */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-72 pointer-events-none" style={{ background: "radial-gradient(60% 100% at 50% 0%, rgba(227,185,100,0.10), transparent 70%)" }} />

      {coinPop && (
        <div className="fixed left-1/2 z-50 rise" style={{ top: 14, transform: "translateX(-50%)" }} aria-live="polite">
          <div className="flex items-center gap-2 px-4 py-2.5 rounded-full" style={{ background: "#E3B964", color: "#14130E", boxShadow: "0 8px 24px rgba(0,0,0,.4)", fontWeight: 700 }}>
            <span className="text-lg">🪙</span> +{coinPop.amount} <span className="font-medium" style={{ opacity: .8 }}>· {coinPop.reason}</span>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="relative max-w-6xl mx-auto px-3 sm:px-5 pt-5 sm:pt-6 pb-4 flex items-center justify-between flex-wrap gap-2.5">
        <div className="flex items-center gap-3">
          <button
            onClick={() => { window.speechSynthesis && window.speechSynthesis.cancel(); setSpeaking(false); setPuzzle(null); setPlansMode(null); setOpeningIdx(null); setScreen("home"); }}
            className="w-11 h-11 rounded-2xl flex items-center justify-center text-2xl shrink-0"
            style={{ background: "linear-gradient(145deg, #E3B964, #9A7430)", color: "#14130E", boxShadow: "0 6px 18px rgba(227,185,100,.25)", border: "none", cursor: "pointer" }}
            aria-label="Home"
          >
            {screen === "home" ? "♞\uFE0E" : "←"}
          </button>
          <div>
            <h1 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.3rem", fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1 }}>The Study</h1>
            <p className="text-xs" style={{ color: "#79857B" }}>{screen === "home" ? "Your friendly talking chess coach" : screen === "puzzles" ? "Puzzles" : screen === "openings" ? "Learn openings" : screen === "shop" ? "Treasure shop" : screen === "parent" ? "Parent dashboard" : "Play a game"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { window.speechSynthesis && window.speechSynthesis.cancel(); setSpeaking(false); setScreen("shop"); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold"
            style={{ border: "1px solid rgba(227,185,100,.4)", background: "rgba(227,185,100,.12)", color: "#E3B964" }}
            title={`${rank.name} — keep earning to rank up!`}
          >
            <span aria-hidden="true">🪙</span>{coins}
            <span className="hidden sm:inline font-normal" style={{ color: "#9AA59C", marginLeft: 4 }}>{rank.icon} {rank.name}</span>
          </button>
          <button
            onClick={() => {
              setVoiceOn((v) => {
                if (v && window.speechSynthesis) { window.speechSynthesis.cancel(); setSpeaking(false); }
                return !v;
              });
            }}
            className="px-3.5 py-2 rounded-full text-sm font-medium transition-colors"
            style={{
              border: `1px solid ${voiceOn ? "rgba(227,185,100,.7)" : "rgba(255,255,255,.1)"}`,
              background: voiceOn ? "rgba(227,185,100,.14)" : "transparent",
              color: voiceOn ? "#E3B964" : "#9AA59C",
            }}
            aria-pressed={voiceOn}
          >
            {voiceOn ? "Voice on" : "Voice off"}
          </button>
          {voiceOn && voiceList.length > 1 && (
            <div className="flex items-center gap-1.5">
            <div className="relative">
              <select
                value={voiceURI || ""}
                onChange={(e) => {
                  const uri = e.target.value;
                  userPickedVoice.current = true;
                  setVoiceURI(uri);
                  storageSet("cc-voice", uri);
                  // little preview so the choice is audible right away
                  if (window.speechSynthesis) {
                    window.speechSynthesis.cancel();
                    const u = new SpeechSynthesisUtterance("Hi! I'm your chess coach.");
                    const vv = window.speechSynthesis.getVoices().find((v) => v.voiceURI === uri);
                    if (vv) u.voice = vv;
                    u.rate = 1; u.pitch = 1;
                    u.onstart = () => setSpeaking(true);
                    u.onend = () => setSpeaking(false);
                    u.onerror = () => setSpeaking(false);
                    window.speechSynthesis.speak(u);
                  }
                }}
                aria-label="Coach voice"
                className="appearance-none rounded-full text-sm font-medium pl-3.5 pr-8 py-2 cursor-pointer"
                style={{ border: "1px solid rgba(255,255,255,.12)", background: "rgba(255,255,255,.04)", color: "#C7CEC6", maxWidth: 190 }}
              >
                {voiceList.map((v, idx) => {
                  const tier = /siri/i.test(v.name + v.voiceURI) ? " · Siri"
                    : /premium/i.test(v.name + v.voiceURI) ? " · Premium"
                    : /enhanced/i.test(v.name + v.voiceURI) ? " · Enhanced" : "";
                  const base = v.name.replace(/\s*\((enhanced|premium)\)\s*/i, "").replace(/\s*\(.*?\)\s*/g, " ").trim();
                  return (
                    <option key={v.voiceURI} value={v.voiceURI} style={{ background: "#1A201B", color: "#E8EAE4" }}>
                      {idx === 0 ? "★ " : ""}{base}{tier}
                    </option>
                  );
                })}
              </select>
              <span className="absolute pointer-events-none" style={{ right: 12, top: "50%", transform: "translateY(-50%)", color: "#7E8A80", fontSize: 10 }}>▼</span>
            </div>
            <button
              onClick={() => {
                userPickedVoice.current = false;
                try { window.storage && window.storage.delete("cc-voice"); } catch (e) { /* ok */ }
                const best = voiceList[0];
                if (best) {
                  setVoiceURI(best.voiceURI);
                  if (window.speechSynthesis) {
                    window.speechSynthesis.cancel();
                    const u = new SpeechSynthesisUtterance("Voice reset! Hi, I'm your chess coach.");
                    u.voice = best; u.rate = 1; u.pitch = 1;
                    u.onstart = () => setSpeaking(true);
                    u.onend = () => setSpeaking(false);
                    u.onerror = () => setSpeaking(false);
                    window.speechSynthesis.speak(u);
                  }
                }
              }}
              className="ghost-btn px-2.5 py-2 text-xs font-medium whitespace-nowrap"
              title="Reset to the best voice"
            >
              Reset
            </button>
            </div>
          )}
          {screen === "play" && (
          <div className="flex p-0.5 rounded-full" style={{ border: "1px solid rgba(255,255,255,.1)" }} role="group" aria-label="Opponent">
            {[
              { on: true, label: "vs Coach" },
              { on: false, label: "2 players" },
            ].map((o) => (
              <button
                key={o.label}
                onClick={() => { setVsCoach(o.on); if (openingIdx !== null) { setOpeningIdx(null); setUserSide("w"); } }}
                className="px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors"
                style={
                  vsCoach === o.on
                    ? { background: "#E3B964", color: "#14130E" }
                    : { color: "#9AA59C" }
                }
                aria-pressed={vsCoach === o.on}
              >
                {o.label}
              </button>
            ))}
          </div>
          )}
        </div>
      </header>

      {screen === "home" && (
        <div className="relative max-w-6xl mx-auto px-4 sm:px-5 pb-12">
          <div className="card p-5 sm:p-6 mb-4">
            <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.4rem", fontWeight: 700, letterSpacing: "-0.01em" }}>Hi champ! What should we do today?</h2>
            <p className="text-sm mt-1" style={{ color: "#9AA59C" }}>Pick puzzles to practice your tricks, learn an opening, or play a real game.</p>
          </div>
          <div className="grid gap-4" style={{ gridTemplateColumns: isWide ? "repeat(2, 1fr)" : "1fr" }}>
            {[
              { key: "puzzles", emoji: "🧩", title: "Puzzles", desc: "Solve tricky chess problems step by step. The coach gives clues if you get stuck.", cta: "Practice" },
              { key: "openings", emoji: "📖", title: "Learn openings", desc: "Watch, then play, then remember — earn three stars for each opening on your journey.", cta: "Learn" },
              { key: "play", emoji: "♟️", title: "Play a game", desc: "Play a full game against the coach and use everything you've learned.", cta: "Play" },
              { key: "shop", emoji: "🛍️", title: "Treasure shop", desc: "Spend your coins on cool new chess pieces and boards. You earn coins by practicing!", cta: "Shop" },
            ].map((c) => (
              <button
                key={c.key}
                onClick={() => {
                  window.speechSynthesis && window.speechSynthesis.cancel(); setSpeaking(false);
                  if (c.key === "play") { maybeDailyBonus(); setPuzzle(null); setOpeningIdx(null); setPlansMode(null); freshGame(); setVsCoach(true); setUserSide("w");
                    setCoach({ glyph: "♟", title: "Let's play!", text: "I'm ready when you are. Move a white piece to start, and I'll play black. Use your openings and watch for tricks!", speak: "Let's play! Move a white piece to start." }); }
                  setScreen(c.key);
                }}
                className="card p-5 text-left transition-transform"
                style={{ cursor: "pointer", border: "1px solid rgba(255,255,255,.08)" }}
              >
                <div className="text-4xl mb-3">{c.emoji}</div>
                <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.15rem", fontWeight: 600 }}>{c.title}</div>
                <p className="text-[13px] mt-1.5 leading-relaxed" style={{ color: "#9AA59C" }}>{c.desc}</p>
                <span className="inline-block mt-4 px-4 py-2 rounded-full text-sm font-semibold" style={{ background: "#E3B964", color: "#14130E" }}>{c.cta} →</span>
              </button>
            ))}
          </div>
          <button
            onClick={() => { window.speechSynthesis && window.speechSynthesis.cancel(); setSpeaking(false); setScreen("parent"); }}
            className="card p-4 mt-4 w-full text-left flex items-center justify-between"
            style={{ cursor: "pointer", border: "1px solid rgba(255,255,255,.08)" }}
          >
            <div className="flex items-center gap-3">
              <span className="text-2xl">👤</span>
              <div>
                <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1rem", fontWeight: 600 }}>Parent dashboard</div>
                <div className="text-[12px]" style={{ color: "#9AA59C" }}>Track progress, strengths, and areas to grow</div>
              </div>
            </div>
            <span style={{ color: "#7E8A80" }}>→</span>
          </button>
          {report && (
            <div className="card p-5 mt-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#79857B" }}>Your chess report</div>
              <div className="flex items-center gap-4 mb-2.5 text-sm" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
                <span><span style={{ color: "#E8EAE4", fontWeight: 700 }}>{report.total}</span> <span style={{ color: "#7E8A80" }}>games</span></span>
                <span style={{ color: "#8FCB7A", fontWeight: 700 }}>{report.wins} <span style={{ fontWeight: 400, color: "#7E8A80" }}>wins</span></span>
                <span style={{ color: "#E0A458", fontWeight: 700 }}>{report.draws} <span style={{ fontWeight: 400, color: "#7E8A80" }}>ties</span></span>
                <span style={{ color: "#E06656", fontWeight: 700 }}>{report.losses} <span style={{ fontWeight: 400, color: "#7E8A80" }}>losses</span></span>
              </div>
              {report.lines.map((l, i2) => (
                <p key={i2} className="text-[13px] leading-relaxed mb-1.5" style={{ color: "#AEB8AF" }}>• {l}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {screen === "puzzles" && !puzzle && (
        <div className="relative max-w-6xl mx-auto px-4 sm:px-5 pb-12">
          <div className="card p-5 mb-4">
            <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.3rem", fontWeight: 700 }}>Puzzle practice</h2>
            <p className="text-sm mt-1" style={{ color: "#9AA59C" }}>Each puzzle is a little chess problem to solve, sometimes in more than one move. Pick a theme to start — I'll give clues if you need them.</p>
          </div>
          <div className="grid gap-4" style={{ gridTemplateColumns: isWide ? "repeat(2, 1fr)" : "1fr" }}>
            {PUZZLE_SETS.map((set) => {
              const done = set.items.filter((p) => puzSolved[p.id]).length;
              return (
                <div key={set.theme} className="card p-5">
                  <div className="flex items-center justify-between mb-1">
                    <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.1rem", fontWeight: 600 }}>{set.theme}</div>
                    <div className="text-xs" style={{ color: "#7E8A80" }}>{done}/{set.items.length} solved</div>
                  </div>
                  <div className="flex gap-1.5 mb-3 mt-2">
                    {set.items.map((p) => (
                      <span key={p.id} className="text-lg" title={`Level ${p.level}`}>{puzSolved[p.id] ? "⭐" : "◦"}</span>
                    ))}
                  </div>
                  <button
                    onClick={() => startPuzzle(set.items.find((p) => !puzSolved[p.id]) || set.items[0])}
                    className="px-4 py-2 rounded-full text-sm font-semibold"
                    style={{ background: "#E3B964", color: "#14130E" }}
                  >
                    {done === set.items.length ? "Practice again" : done > 0 ? "Keep going" : "Start"} →
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {screen === "shop" && (
        <div className="relative max-w-6xl mx-auto px-4 sm:px-5 pb-12">
          <div className="card p-5 mb-4 flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.3rem", fontWeight: 700 }}>Treasure shop 🛍️</h2>
              <p className="text-sm mt-1" style={{ color: "#9AA59C" }}>Tap to buy. Already have it? Tap to use it on your board!</p>
            </div>
            <div className="flex items-center gap-2 px-4 py-2 rounded-full text-base font-bold" style={{ border: "1px solid rgba(227,185,100,.4)", background: "rgba(227,185,100,.12)", color: "#E3B964" }}>
              🪙 {coins}
            </div>
          </div>

          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2 mt-2" style={{ color: "#79857B" }}>Chess pieces</div>
          <div className="grid gap-3 mb-5" style={{ gridTemplateColumns: isWide ? "repeat(3, 1fr)" : "repeat(2, 1fr)" }}>
            {Object.entries(PIECE_SETS).map(([key, set]) => {
              const have = (owned.piece || []).includes(key);
              const on = equipped.piece === key;
              const afford = coins >= set.price;
              return (
                <div key={key} className="card p-4 flex flex-col items-center text-center" style={on ? { border: "1px solid rgba(227,185,100,.7)" } : undefined}>
                  <div className="flex items-center justify-center gap-2 mb-2 rounded-lg w-full py-3" style={{ background: "linear-gradient(135deg, #66755F 50%, #E9E5D6 50%)" }}>
                    {set.kind === "emoji" ? (
                      <>
                        <span className="flex items-center justify-center rounded-full" style={{ width: 38, height: 38, background: "rgba(255,255,255,.92)", fontSize: "1.4rem", boxShadow: "0 1px 3px rgba(0,0,0,.4)" }}>{set.glyphs.k}</span>
                        <span className="flex items-center justify-center rounded-full" style={{ width: 38, height: 38, background: "rgba(28,24,18,.86)", fontSize: "1.4rem", filter: "grayscale(35%) brightness(.92)", boxShadow: "0 1px 3px rgba(0,0,0,.5)" }}>{set.glyphs.q}</span>
                      </>
                    ) : (
                      <>
                        <span style={{ fontSize: "1.9rem", color: set.white, textShadow: "0 0 2px rgba(0,0,0,.8)" }}>{set.glyphs.k}</span>
                        <span style={{ fontSize: "1.9rem", color: set.black, textShadow: "0 0 1px rgba(255,255,255,.3)" }}>{set.glyphs.q}</span>
                      </>
                    )}
                  </div>
                  <div className="text-[13px] font-semibold mb-2">{set.name}</div>
                  <button
                    onClick={() => buyCosmetic("piece", key)}
                    disabled={!have && !afford}
                    className="w-full px-3 py-1.5 rounded-full text-xs font-semibold"
                    style={on ? { background: "rgba(143,203,122,.18)", color: "#8FCB7A", border: "1px solid rgba(143,203,122,.5)" }
                      : have ? { background: "rgba(255,255,255,.06)", color: "#C7CEC6", border: "1px solid rgba(255,255,255,.12)" }
                      : afford ? { background: "#E3B964", color: "#14130E" }
                      : { background: "rgba(255,255,255,.04)", color: "#6E796F", border: "1px solid rgba(255,255,255,.08)" }}
                  >
                    {on ? "✓ Using" : have ? "Use this" : afford ? `Buy · 🪙${set.price}` : `🔒 🪙${set.price}`}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#79857B" }}>Boards</div>
          <div className="grid gap-3" style={{ gridTemplateColumns: isWide ? "repeat(3, 1fr)" : "repeat(2, 1fr)" }}>
            {Object.entries(BOARD_THEMES).map(([key, bt]) => {
              const have = (owned.board || []).includes(key);
              const on = equipped.board === key;
              const afford = coins >= bt.price;
              return (
                <div key={key} className="card p-4 flex flex-col items-center text-center" style={on ? { border: "1px solid rgba(227,185,100,.7)" } : undefined}>
                  <div className="mb-2 rounded-lg overflow-hidden w-full" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", aspectRatio: "2 / 1" }}>
                    {Array.from({ length: 8 }, (_, n) => {
                      const rr = Math.floor(n / 4), cc = n % 4;
                      const d = (rr + cc) % 2 === 1;
                      return <div key={n} style={{ background: d ? bt.dark : bt.light }} />;
                    })}
                  </div>
                  <div className="text-[13px] font-semibold mb-2">{bt.name}</div>
                  <button
                    onClick={() => buyCosmetic("board", key)}
                    disabled={!have && !afford}
                    className="w-full px-3 py-1.5 rounded-full text-xs font-semibold"
                    style={on ? { background: "rgba(143,203,122,.18)", color: "#8FCB7A", border: "1px solid rgba(143,203,122,.5)" }
                      : have ? { background: "rgba(255,255,255,.06)", color: "#C7CEC6", border: "1px solid rgba(255,255,255,.12)" }
                      : afford ? { background: "#E3B964", color: "#14130E" }
                      : { background: "rgba(255,255,255,.04)", color: "#6E796F", border: "1px solid rgba(255,255,255,.08)" }}
                  >
                    {on ? "✓ Using" : have ? "Use this" : afford ? `Buy · 🪙${bt.price}` : `🔒 🪙${bt.price}`}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="text-[12px] mt-5 text-center" style={{ color: "#6E796F" }}>Earn coins by solving puzzles, learning openings, and playing games. Win or lose, trying always earns coins!</p>
        </div>
      )}

      {screen === "parent" && (
        <div className="relative max-w-3xl mx-auto px-4 sm:px-5 pb-12">
          <div className="card p-5 mb-4">
            <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.3rem", fontWeight: 700 }}>Parent dashboard</h2>
            <p className="text-sm mt-1" style={{ color: "#9AA59C" }}>A snapshot of how things are going. Estimates get more accurate the more games are played.</p>
          </div>

          {insights.total === 0 ? (
            <div className="card p-6 text-center">
              <div className="text-3xl mb-2">📊</div>
              <p style={{ color: "#AEB8AF" }}>No full games played yet. Play a few games and solve some puzzles, and progress insights will appear here.</p>
              <p className="text-sm mt-2" style={{ color: "#7E8A80" }}>Puzzles solved so far: {insights.solvedCount} / {insights.puzzleTotal}</p>
            </div>
          ) : (
            <>
              <div className="grid gap-3 mb-4" style={{ gridTemplateColumns: isWide ? "repeat(4, 1fr)" : "repeat(2, 1fr)" }}>
                {[
                  { label: "Estimated level", value: `~${insights.estElo}`, sub: "rough ELO" },
                  { label: "Games played", value: insights.total, sub: `${insights.wins}W · ${insights.draws}D · ${insights.losses}L` },
                  { label: "Puzzles solved", value: `${insights.solvedCount}/${insights.puzzleTotal}`, sub: "tactics" },
                  { label: "Opening stars", value: `${insights.openingStars}/${insights.openingMax}`, sub: "journey" },
                ].map((m) => (
                  <div key={m.label} className="card p-4">
                    <div className="text-[11px] uppercase tracking-wide" style={{ color: "#79857B" }}>{m.label}</div>
                    <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.5rem", fontWeight: 700, color: "#E8EAE4" }}>{m.value}</div>
                    <div className="text-[12px]" style={{ color: "#7E8A80" }}>{m.sub}</div>
                  </div>
                ))}
              </div>

              <div className="grid gap-3" style={{ gridTemplateColumns: isWide ? "repeat(2, 1fr)" : "1fr" }}>
                <div className="card p-5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#8FCB7A" }}>Strengths</div>
                  {insights.strengths.length ? insights.strengths.map((s, i) => (
                    <p key={i} className="text-[13px] leading-relaxed mb-1.5" style={{ color: "#C7CEC6" }}>✓ {s}</p>
                  )) : <p className="text-[13px]" style={{ color: "#7E8A80" }}>Building these — keep playing!</p>}
                </div>
                <div className="card p-5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#E0A458" }}>Areas to grow</div>
                  {insights.weaknesses.length ? insights.weaknesses.map(([w], i) => (
                    <p key={i} className="text-[13px] leading-relaxed mb-1.5" style={{ color: "#C7CEC6" }}>• {w}</p>
                  )) : <p className="text-[13px]" style={{ color: "#7E8A80" }}>No clear weak spots yet — nice and balanced.</p>}
                </div>
              </div>

              <div className="card p-5 mt-3">
                <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#79857B" }}>Habits</div>
                <div className="grid gap-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div className="text-[13px]" style={{ color: "#AEB8AF" }}>Castles early: <span style={{ color: "#E8EAE4", fontWeight: 600 }}>{Math.round(insights.castledRate * 100)}%</span> of games</div>
                  <div className="text-[13px]" style={{ color: "#AEB8AF" }}>Avg. blunders/game: <span style={{ color: "#E8EAE4", fontWeight: 600 }}>{insights.avgBlund.toFixed(1)}</span></div>
                  <div className="text-[13px]" style={{ color: "#AEB8AF" }}>Strong moves/game: <span style={{ color: "#E8EAE4", fontWeight: 600 }}>{insights.avgBang.toFixed(1)}</span></div>
                  <div className="text-[13px]" style={{ color: "#AEB8AF" }}>Mistake trend: <span style={{ color: insights.blundTrend > 0 ? "#8FCB7A" : "#E0A458", fontWeight: 600 }}>{insights.blundTrend === null ? "—" : insights.blundTrend > 0 ? "improving" : "watch"}</span></div>
                </div>
              </div>

              <div className="card p-5 mt-3">
                <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#79857B" }}>How to help this week</div>
                <p className="text-[13px] leading-relaxed" style={{ color: "#AEB8AF" }}>
                  {insights.weaknesses.length
                    ? `Try a few Puzzles together focused on "${insights.weaknesses[0][0].includes("Hanging") ? "keeping pieces safe" : insights.weaknesses[0][0].includes("queen") ? "developing minor pieces before the queen" : "centralizing knights"}." Ask him to say out loud what each move is trying to do before he plays it.`
                    : "He's well-rounded right now. Keep mixing puzzles, openings, and games — and ask him to explain his thinking aloud, which deepens understanding."}
                </p>
              </div>

              <p className="text-[12px] mt-4 text-center" style={{ color: "#6E796F" }}>
                The estimated level is a rough guide from games played against the coach's levels — treat it as a trend, not a precise rating.
              </p>
            </>
          )}
        </div>
      )}

      {screen !== "home" && screen !== "shop" && screen !== "parent" && !(screen === "puzzles" && !puzzle) && (
      <main
        className="layout relative max-w-6xl mx-auto px-3 sm:px-5 pb-12"
        style={{
          display: "grid",
          gridTemplateColumns: isWide ? "minmax(0, 1.05fr) minmax(320px, 0.95fr)" : "minmax(0, 1fr)",
          gap: isWide ? "1.25rem" : "1rem",
          alignItems: "start",
        }}
      >
        {/* Board column */}
        <section className="col" style={colStyle}>
          <div className="card order-1 p-2.5 sm:p-5" style={{ order: 1 }}>
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${thinking || (vsCoach && st.turn === "b" && !gameOver) ? "pulsing" : ""}`} style={{ background: dotColor }} aria-hidden="true" />
                <span className="text-sm font-medium truncate" style={{ color: inCheckNow && !gameOver ? "#E0A458" : "#D8DDD6" }}>{status}</span>
              </div>
              {puzzle ? (
                <div className="flex gap-2 shrink-0">
                  {!gameOver && <button onClick={puzzleHint} className="ghost-btn px-3 py-1.5 text-sm">💡 Hint</button>}
                  {gameOver && <button onClick={nextPuzzle} className="px-3 py-1.5 text-sm rounded-lg font-semibold" style={{ background: "#E3B964", color: "#14130E" }}>Next →</button>}
                  <button onClick={() => startPuzzle(puzzle)} className="ghost-btn px-3 py-1.5 text-sm">Retry</button>
                </div>
              ) : (
                <div className="flex gap-2 shrink-0">
                  <button
                    onClick={undo}
                    className={`px-3 py-1.5 text-sm rounded-lg font-medium transition-colors ${better ? "pulsing" : "ghost-btn"}`}
                    style={better ? { background: "#E3B964", color: "#14130E", border: "1px solid #E3B964" } : undefined}
                  >
                    {better ? "⟲ Take back — see better!" : "Take back"}
                  </button>
                  <button onClick={reset} className="ghost-btn px-3 py-1.5 text-sm">New game</button>
                </div>
              )}
            </div>

            {vsCoach && !activeOpening && !puzzle && (
              <div className="flex items-center gap-1.5 mb-3 flex-wrap">
                {LEVELS.map((l, i) => (
                  <button
                    key={l.elo}
                    onClick={() => setLevelIdx(i)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                    style={
                      i === levelIdx
                        ? { background: "rgba(227,185,100,.16)", border: "1px solid rgba(227,185,100,.7)", color: "#E3B964" }
                        : { border: "1px solid rgba(255,255,255,.08)", color: "#8B968D" }
                    }
                    aria-pressed={i === levelIdx}
                    title={`${l.label} · ~${l.elo} ELO`}
                  >
                    {l.elo}<span className="font-normal hidden sm:inline" style={{ opacity: .75 }}> {l.label}</span>
                  </button>
                ))}
              </div>
            )}

            {plansMode && (
              <div className="mb-3 rounded-xl p-3 flex items-center justify-between gap-3 flex-wrap" style={{ background: "rgba(227,185,100,.07)", border: "1px solid rgba(227,185,100,.3)" }}>
                <div className="text-sm font-semibold" style={{ color: "#E3B964", fontFamily: "'Space Grotesk', sans-serif" }}>
                  {OPENINGS[plansMode.i].name} — secret plans <span className="font-normal" style={{ color: "#9AA59C" }}>· just watch!</span>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button onClick={skipPlans} className="ghost-btn px-3 py-1.5 text-xs font-medium">Skip</button>
                  <button onClick={exitPlans} className="ghost-btn px-3 py-1.5 text-xs font-medium">Exit</button>
                </div>
              </div>
            )}

            {chapterGame !== null && !plansMode && (
              <div className="mb-3 rounded-xl p-3 flex items-center justify-between gap-3 flex-wrap" style={{ background: "rgba(227,185,100,.07)", border: "1px solid rgba(227,185,100,.3)" }}>
                <div className="text-sm font-semibold" style={{ color: "#E3B964", fontFamily: "'Space Grotesk', sans-serif" }}>
                  {OPENINGS[chapterGame].name} — the big game! <span className="font-normal" style={{ color: "#9AA59C" }}>· playing for your third star ⭐</span>
                </div>
                <button onClick={() => setChapterGame(null)} className="ghost-btn px-3 py-1.5 text-xs font-medium shrink-0">Exit chapter</button>
              </div>
            )}

            {activeOpening && (
              <div className="mb-3 rounded-xl p-3" style={{ background: "rgba(227,185,100,.07)", border: "1px solid rgba(227,185,100,.3)" }}>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold" style={{ color: "#E3B964", fontFamily: "'Space Grotesk', sans-serif" }}>
                      {activeOpening.name} <span className="font-normal" style={{ color: "#9AA59C" }}>· you play {userSide === "w" ? "White" : "Black"}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1.5" aria-label="Learning phase">
                      {[
                        { id: "demo", label: "1 Watch" },
                        { id: "guided", label: "2 Guided" },
                        { id: "solo", label: "3 On your own" },
                      ].map((ph) => (
                        <span
                          key={ph.id}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                          style={
                            openingPhase === ph.id
                              ? { background: "#E3B964", color: "#14130E" }
                              : { border: "1px solid rgba(255,255,255,.12)", color: "#7E8A80" }
                          }
                        >
                          {ph.label}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2 shrink-0 flex-wrap">
                    {openingPhase === "demo" && (
                      <button onClick={skipDemo} className="ghost-btn px-3 py-1.5 text-xs font-medium">Skip to practice</button>
                    )}
                    {openingPhase === "solo" && (
                      <button onClick={giveHint} className="ghost-btn px-3 py-1.5 text-xs font-medium" disabled={st.turn !== userSide}>Hint</button>
                    )}
                    {openingPhase !== "demo" && (
                      <button onClick={showMe} className="ghost-btn px-3 py-1.5 text-xs font-medium" disabled={st.turn !== userSide}>Show me</button>
                    )}
                    <button onClick={exitOpening} className="ghost-btn px-3 py-1.5 text-xs font-medium">Exit</button>
                  </div>
                </div>
                <div className="mt-2.5 h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,.08)" }}>
                  <div className="h-full rounded-full" style={{ width: `${(moveList.length / activeOpening.line.length) * 100}%`, background: "#E3B964", transition: "width .4s ease" }} />
                </div>
              </div>
            )}

            <div className="relative board-wrap" style={{ width: "100%", maxWidth: isWide ? "min(100%, 620px, calc(100vh - 240px))" : "100%", margin: "0 auto" }}>
            <div className="grid grid-cols-8 rounded-xl overflow-hidden select-none" style={{ aspectRatio: "1 / 1", gridTemplateRows: "repeat(8, 1fr)", boxShadow: "0 18px 50px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.06)" }}>
              {Array.from({ length: 64 }, (_, pos) => {
                const i = flipped ? 63 - pos : pos;
                const p = st.board[i];
                const r = Math.floor(i / 8), f = i % 8;
                const dark = (r + f) % 2 === 1;
                const isSel = sel === i;
                const isLast = lastSet.has(i);
                const isTarget = legalSet.has(i);
                return (
                  <button
                    key={i}
                    onClick={() => onSquare(i)}
                    aria-label={`${sqName(i)}${p ? `, ${p.c === "w" ? "white" : "black"} ${NAME[p.t]}` : ""}`}
                    className="sq-btn relative overflow-hidden"
                    style={{
                      background: isSel ? "#E3B964" : dark ? theme.dark : theme.light,
                      boxShadow: isLast && !isSel ? "inset 0 0 0 9999px rgba(227,185,100,0.30)" : "none",
                      cursor: "pointer",
                      minWidth: 0,
                      minHeight: 0,
                    }}
                  >
                    {pos % 8 === 0 && (
                      <span className="absolute top-0.5 left-1 text-[10px] font-medium" style={{ color: dark ? theme.light : theme.dark, fontFamily: "'IBM Plex Mono', monospace" }}>{8 - r}</span>
                    )}
                    {Math.floor(pos / 8) === 7 && (
                      <span className="absolute bottom-0 right-1 text-[10px] font-medium" style={{ color: dark ? theme.light : theme.dark, fontFamily: "'IBM Plex Mono', monospace" }}>{FILES[f]}</span>
                    )}
                    {p && (pieceSet.kind === "emoji" ? (
                      <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <span
                          className="flex items-center justify-center rounded-full"
                          style={{
                            width: "78%", height: "78%",
                            background: p.c === "w" ? "rgba(255,255,255,.92)" : "rgba(28,24,18,.86)",
                            boxShadow: p.c === "w" ? "0 1px 3px rgba(0,0,0,.4)" : "0 1px 3px rgba(0,0,0,.5), inset 0 0 0 1.5px rgba(255,255,255,.25)",
                            fontSize: isWide ? "min(3.6vw, 1.9rem)" : "min(7.2vw, 1.9rem)",
                            lineHeight: 1,
                            filter: p.c === "b" ? "grayscale(35%) brightness(.92)" : "none",
                          }}
                        >
                          {pieceSet.glyphs[p.t]}
                        </span>
                      </span>
                    ) : (
                      <span
                        className="absolute inset-0 flex items-center justify-center pointer-events-none"
                        style={{
                          fontSize: isWide ? "min(5.2vw, 2.75rem)" : "min(10.5vw, 2.75rem)",
                          lineHeight: 1,
                          fontFamily: "'Segoe UI Symbol', 'Noto Sans Symbols 2', 'Arial Unicode MS', sans-serif",
                          color: p.c === "w" ? pieceSet.white : pieceSet.black,
                          textShadow: p.c === "w"
                            ? "0 0 2px rgba(0,0,0,.8), 0 2px 3px rgba(0,0,0,.45)"
                            : "0 0 1px rgba(255,255,255,.3)",
                        }}
                      >
                        {pieceSet.glyphs[p.t] + "\uFE0E"}
                      </span>
                    ))}
                    {isTarget && (
                      <span
                        className="absolute"
                        style={
                          p
                            ? { inset: 0, boxShadow: "inset 0 0 0 4px rgba(227,185,100,.9)", borderRadius: 3 }
                            : { inset: 0, margin: "auto", width: "26%", height: "26%", borderRadius: "9999px", background: "rgba(227,185,100,.9)" }
                        }
                      />
                    )}
                    {glowMove && (i === glowMove.from || i === glowMove.to) && !isSel && (
                      <span className="hint-sq absolute" style={{ inset: 0 }} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
            {displayMarks.length > 0 && (
              <svg className="absolute inset-0 pointer-events-none" viewBox="0 0 8 8" aria-hidden="true" style={{ zIndex: 3 }}>
                <defs>
                  {Object.entries({ a: "#E25A4B", s: "#6FBF63", i: "#E9BD5A" }).map(([k, c]) => (
                    <marker key={k} id={`arrhead-${k}`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.4" markerHeight="3.4" orient="auto-start-reverse">
                      <path d="M0,0 L10,5 L0,10 z" fill={c} />
                    </marker>
                  ))}
                </defs>
                {displayMarks.map((mk, idx) => {
                  const colors = { a: "#E25A4B", s: "#6FBF63", i: "#E9BD5A" };
                  const [x1, y1] = arrowCenter(mk.from);
                  const [x2, y2] = arrowCenter(mk.to);
                  const dx = x2 - x1, dy = y2 - y1;
                  const len = Math.hypot(dx, dy) || 1;
                  const ux = dx / len, uy = dy / len;
                  const sx = x1 + ux * 0.32, sy = y1 + uy * 0.32; // start outside the piece
                  const ex = x2 - ux * 0.42, ey = y2 - uy * 0.42; // leave room for the head
                  return (
                    <line
                      key={idx}
                      x1={sx} y1={sy} x2={ex} y2={ey}
                      stroke={colors[mk.k] || colors.i}
                      strokeWidth="0.16"
                      strokeLinecap="round"
                      opacity="0.9"
                      markerEnd={`url(#arrhead-${mk.k in colors ? mk.k : "i"})`}
                    />
                  );
                })}
              </svg>
            )}
            </div>
          </div>

          {/* Scoresheet */}
          {!puzzle && (
          <div className="card order-4 p-4" style={{ order: 4 }}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2.5" style={{ color: "#79857B" }}>Scoresheet</div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm leading-relaxed" style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#D5DAD2" }}>
              {moveList.length === 0 && <span style={{ color: "#5E6A60" }}>No moves yet — White begins.</span>}
              {moveList.map((m, idx) => (
                <span key={idx}>
                  {idx % 2 === 0 && <span style={{ color: "#79857B" }}>{Math.floor(idx / 2) + 1}. </span>}
                  {m.san}
                  {m.glyph !== "·" && m.glyph !== "…" && (
                    <span style={{ color: glyphColor(m.glyph), fontWeight: 600 }}>{m.glyph === "#" ? "" : m.glyph}</span>
                  )}
                </span>
              ))}
            </div>
          </div>
          )}
        </section>

        {/* Coach column */}
        <section className="col" style={colStyle}>
          <div className="card order-2 p-4 sm:p-5" style={{ order: 2 }}>
            <div key={coach.title + coach.text.slice(0, 24)} className="rise flex items-start gap-4">
              <div className="relative shrink-0">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{
                    background: "rgba(227,185,100,.1)",
                    border: "1px solid rgba(227,185,100,.45)",
                    color: glyphColor(coach.glyph),
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontSize: "1.35rem",
                    fontWeight: 700,
                  }}
                  aria-hidden="true"
                >
                  {coach.glyph}
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: "1.1rem", fontWeight: 600, letterSpacing: "-0.01em" }}>{coach.title}</h2>
                  {speaking && (
                    <span className="eq flex items-end gap-0.5 h-3.5" aria-label="Coach is speaking"><span /><span /><span /></span>
                  )}
                </div>
                <p className="mt-1.5 text-[14.5px] leading-relaxed" style={{ color: "#AEB8AF" }}>{coach.text}</p>
                {coach.speak && (
                  <button
                    onClick={() => speak(coach.speak.length > 40 ? coach.speak : coach.text)}
                    className="ghost-btn mt-3.5 text-xs font-medium px-3 py-1.5"
                  >
                    ▶ Hear it again
                  </button>
                )}
              </div>
            </div>
          </div>

          {screen === "openings" && (
          <div className="card order-3 p-4 sm:p-5" style={{ order: 3 }}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-1" style={{ color: "#79857B" }}>Your chess journey</div>
            <p className="text-xs mb-3" style={{ color: "#6E796F" }}>Earn three stars in each adventure: ⭐ learn the opening, ⭐ discover its secret middle-game plans, ⭐ play a real game. Three stars unlocks the next adventure!</p>
            <div className="flex flex-col gap-2">
              {JOURNEY.map((oi, pos) => {
                const o = OPENINGS[oi];
                const stt = progress[o.name] || {};
                const unlocked = pos === 0 || !!(progress[OPENINGS[JOURNEY[pos - 1]].name] || {}).mastered;
                const stars = (stt.learned ? 1 : 0) + (stt.explored ? 1 : 0) + (stt.mastered ? 1 : 0);
                const action = !unlocked
                  ? null
                  : !stt.learned
                  ? { label: "Learn!", fn: () => startOpening(oi) }
                  : !stt.explored
                  ? { label: "Plans!", fn: () => startPlans(oi) }
                  : !stt.mastered
                  ? { label: "Play game!", fn: () => startChapterGame(oi) }
                  : { label: "Replay", fn: () => startOpening(oi) };
                return (
                  <div key={o.name} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5" style={{ border: "1px solid rgba(255,255,255,.08)", opacity: unlocked ? 1 : 0.45 }}>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate" style={{ color: "#E8EAE4" }}>{unlocked ? "" : "🔒 "}{o.name} <span className="text-[10px] font-normal" style={{ color: "#7E8A80" }}>· {o.side === "w" ? "White" : "Black"}</span></div>
                      <div className="text-[12px] mt-0.5" style={{ letterSpacing: "0.12em" }}>
                        <span style={{ color: "#E9BD5A" }}>{"★".repeat(stars)}</span>
                        <span style={{ color: "#3E473F" }}>{"★".repeat(3 - stars)}</span>
                      </div>
                    </div>
                    {action && (
                      <button
                        onClick={action.fn}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors"
                        style={stars < 3 ? { background: "#E3B964", color: "#14130E" } : { border: "1px solid rgba(255,255,255,.12)", color: "#B7C0B8" }}
                      >
                        {action.label}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          )}

          {screen === "openings" && report && (
            <div className="card order-5 p-4 sm:p-5" style={{ order: 5 }}>
              <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-2" style={{ color: "#79857B" }}>Your chess report</div>
              <div className="flex items-center gap-4 mb-2.5 text-sm" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
                <span><span style={{ color: "#E8EAE4", fontWeight: 700 }}>{report.total}</span> <span style={{ color: "#7E8A80" }}>games</span></span>
                <span style={{ color: "#8FCB7A", fontWeight: 700 }}>{report.wins} <span style={{ fontWeight: 400, color: "#7E8A80" }}>wins</span></span>
                <span style={{ color: "#E0A458", fontWeight: 700 }}>{report.draws} <span style={{ fontWeight: 400, color: "#7E8A80" }}>ties</span></span>
                <span style={{ color: "#E06656", fontWeight: 700 }}>{report.losses} <span style={{ fontWeight: 400, color: "#7E8A80" }}>losses</span></span>
              </div>
              {report.lines.map((l, i2) => (
                <p key={i2} className="text-[13px] leading-relaxed mb-1.5" style={{ color: "#AEB8AF" }}>• {l}</p>
              ))}
            </div>
          )}

          {screen === "play" && (
          <div className="card order-6 p-4 sm:p-5" style={{ order: 6 }}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] mb-3" style={{ color: "#79857B" }}>Chess stories — tap to hear</div>
            <div className="flex flex-wrap gap-2">
              {CONCEPTS.map((c) => (
                <button key={c.name} onClick={() => showConcept(c)} className="chip px-3 py-1.5 rounded-full text-[13px]">
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          )}

          <div className="order-7 px-1 text-[13px] leading-relaxed" style={{ order: 7, color: "#6E796F" }}>
            The coach's marks: <span style={{ color: "#8FCB7A", fontWeight: 600 }}>!</span> great move ·{" "}
            <span style={{ color: "#E0A458", fontWeight: 600 }}>?!</span> hmm, careful ·{" "}
            <span style={{ color: "#E06656", fontWeight: 600 }}>??</span> oops! Arrows on the board:{" "}
            <span style={{ color: "#E25A4B", fontWeight: 600 }}>red</span> means "I'm attacking you!",{" "}
            <span style={{ color: "#6FBF63", fontWeight: 600 }}>green</span> means "I've got you, buddy" (protecting), and{" "}
            <span style={{ color: "#E9BD5A", fontWeight: 600 }}>gold</span> shows ideas and clues. Lower coach strengths make more
            mistakes, like a new player would. Pawns that reach the far side turn into queens all by themselves.
          </div>
        </section>
      </main>
      )}
    </div>
  );
}
