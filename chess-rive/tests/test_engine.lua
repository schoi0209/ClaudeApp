-- Run from the repo root:  lua5.1 chess-rive/tests/test_engine.lua
package.path = "chess-rive/scripts/?.lua;" .. package.path
local Chess = require("ChessEngine")

local failures, passes = 0, 0
local function check(name, got, want)
	if got == want then
		passes = passes + 1
		print(string.format("  ok   %-48s %s", name, tostring(got)))
	else
		failures = failures + 1
		print(string.format("  FAIL %-48s got %s want %s", name, tostring(got), tostring(want)))
	end
end

-- Perft: standard reference counts (chessprogramming.org/Perft_Results)
print("perft")
local perfts = {
	{ "start", Chess.START_FEN, { 20, 400, 8902, 197281 } },
	{ "kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", { 48, 2039, 97862 } },
	{ "pos3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", { 14, 191, 2812, 43238 } },
	{ "pos4", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", { 6, 264, 9467 } },
	{ "pos5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", { 44, 1486, 62379 } },
}
for _, t in ipairs(perfts) do
	local g = Chess.new(t[2])
	for d, want in ipairs(t[3]) do
		check(t[1] .. " depth " .. d, g:perft(d), want)
	end
	check(t[1] .. " fen round-trip", g:fen(), t[2])
end

print("rules")
-- Fool's mate
local g = Chess.new()
for _, u in ipairs({ "f2f3", "e7e5", "g2g4" }) do
	g:playUci(u)
end
local rec = g:playUci("d8h4")
check("fool's mate SAN", rec.san, "Qh4#")
local st, winner = g:status()
check("fool's mate status", st, "checkmate")
check("fool's mate winner", winner, Chess.BLACK)

-- Stalemate
g = Chess.new("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")
check("stalemate", (g:status()), "stalemate")

-- En passant
g = Chess.new()
for _, u in ipairs({ "e2e4", "a7a6", "e4e5", "d7d5" }) do
	g:playUci(u)
end
rec = g:playUci("e5d6")
check("en passant SAN", rec and rec.san, "exd6")
check("en passant removes pawn", g.board[Chess.squareFromName("d5")], 0)
g:undo()
check("undo en passant restores pawn", g.board[Chess.squareFromName("d5")], -Chess.PAWN)

-- Castling both sides + SAN
g = Chess.new("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1")
rec = g:playUci("e1g1")
check("O-O SAN", rec.san, "O-O")
check("rook moved to f1", g.board[Chess.squareFromName("f1")], Chess.ROOK)
rec = g:playUci("e8c8")
check("O-O-O SAN", rec.san, "O-O-O")
check("rook moved to d8", g.board[Chess.squareFromName("d8")], -Chess.ROOK)

-- Castling through check is illegal
g = Chess.new("r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1")
check("no castling through check", g:findMove(4, 6), nil)

-- Promotion with choice
g = Chess.new("8/P6k/8/8/8/8/8/K7 w - - 0 1")
check("isPromotion", g:isPromotion(Chess.squareFromName("a7"), Chess.squareFromName("a8")), true)
rec = g:playUci("a7a8n")
check("underpromotion SAN", rec.san, "a8=N")
check("knight on a8", g.board[Chess.squareFromName("a8")], Chess.KNIGHT)

-- SAN disambiguation
g = Chess.new("k7/8/8/8/8/8/8/KN3N2 w - - 0 1")
rec = g:playUci("b1d2")
check("SAN file disambiguation", rec.san, "Nbd2")

-- Draws
g = Chess.new("8/8/8/4k3/8/8/8/4K1N1 w - - 0 1")
check("insufficient material K+N", (g:status()), "material")
g = Chess.new()
for _ = 1, 2 do
	for _, u in ipairs({ "g1f3", "g8f6", "f3g1", "f6g8" }) do
		g:playUci(u)
	end
end
check("threefold repetition", (g:status()), "repetition")
g = Chess.new("8/8/8/4k3/8/8/R7/4K3 w - - 100 80")
check("fifty-move rule", (g:status()), "fifty")

-- Undo everything returns to start
g = Chess.new()
for _, u in ipairs({ "e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "e1g1" }) do
	g:playUci(u)
end
for _ = 1, 7 do
	g:undo()
end
check("undo to start", g:fen(), Chess.START_FEN)

print("ai")
g = Chess.new("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1")
local m = g:bestMove(3)
check("AI finds back-rank mate", Chess.squareName(m.from) .. Chess.squareName(m.to), "d1d8")
g = Chess.new("rnb1kbnr/pppp1ppp/8/4p3/5PPq/8/PPPPP2P/RNBQKBNR w KQkq - 1 3")
check("AI with no moves returns nil", g:bestMove(2), nil)
g = Chess.new("4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1")
m = g:bestMove(2)
check("AI takes hanging queen", Chess.squareName(m.to), "d5")

local t0 = os.clock()
g = Chess.new("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3")
g:bestMove(3)
print(string.format("  info depth-3 search from opening: %.2fs", os.clock() - t0))

print(string.format("\n%d passed, %d failed", passes, failures))
os.exit(failures == 0 and 0 or 1)
