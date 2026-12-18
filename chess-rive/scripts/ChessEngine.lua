--!nonstrict
-- ChessEngine: complete chess rules + a small alpha-beta AI.
--
-- Written in the common subset of Lua 5.1 and Luau, so the same file runs in
-- Rive scripting (Luau) inside the .riv on iOS / Android / Flutter / React
-- Native, and under a plain Lua interpreter for the test suite.
--
-- Squares are 0..63: a1 = 0, h1 = 7, a8 = 56, h8 = 63  (sq = rank * 8 + file).
-- Pieces are signed integers: + white, - black. 1 P, 2 N, 3 B, 4 R, 5 Q, 6 K.

local Chess = {}
Chess.__index = Chess

local PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING = 1, 2, 3, 4, 5, 6
local WHITE, BLACK = 1, -1

Chess.PAWN, Chess.KNIGHT, Chess.BISHOP = PAWN, KNIGHT, BISHOP
Chess.ROOK, Chess.QUEEN, Chess.KING = ROOK, QUEEN, KING
Chess.WHITE, Chess.BLACK = WHITE, BLACK

Chess.START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

local KNIGHT_D = { { 1, 2 }, { 2, 1 }, { 2, -1 }, { 1, -2 }, { -1, -2 }, { -2, -1 }, { -2, 1 }, { -1, 2 } }
local KING_D = { { 1, 0 }, { 1, 1 }, { 0, 1 }, { -1, 1 }, { -1, 0 }, { -1, -1 }, { 0, -1 }, { 1, -1 } }
local DIAG_D = { { 1, 1 }, { 1, -1 }, { -1, 1 }, { -1, -1 } }
local ORTHO_D = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }

local PIECE_CHARS = { "p", "n", "b", "r", "q", "k" }
local CHAR_PIECES = { p = PAWN, n = KNIGHT, b = BISHOP, r = ROOK, q = QUEEN, k = KING }
local SAN_LETTER = { "", "N", "B", "R", "Q", "K" }
local FILES = "abcdefgh"

local function fileOf(s)
	return s % 8
end
local function rankOf(s)
	return math.floor(s / 8)
end
local function onBoard(f, r)
	return f >= 0 and f < 8 and r >= 0 and r < 8
end
local function sign(p)
	if p > 0 then
		return 1
	elseif p < 0 then
		return -1
	end
	return 0
end

function Chess.squareName(s)
	local f = fileOf(s)
	return string.sub(FILES, f + 1, f + 1) .. tostring(rankOf(s) + 1)
end

function Chess.squareFromName(name)
	local f = string.find(FILES, string.sub(name, 1, 1), 1, true)
	local r = tonumber(string.sub(name, 2, 2))
	if not f or not r then
		return nil
	end
	return (r - 1) * 8 + (f - 1)
end

-- ---------------------------------------------------------------------------
-- Construction / FEN
-- ---------------------------------------------------------------------------

function Chess.new(fen)
	local self = setmetatable({}, Chess)
	self:load(fen or Chess.START_FEN)
	return self
end

function Chess:load(fen)
	local parts = {}
	for token in string.gmatch(fen, "%S+") do
		parts[#parts + 1] = token
	end
	local board = {}
	for i = 0, 63 do
		board[i] = 0
	end
	self.kingSq = { [WHITE] = -1, [BLACK] = -1 }
	local r, f = 7, 0
	for i = 1, #parts[1] do
		local c = string.sub(parts[1], i, i)
		if c == "/" then
			r = r - 1
			f = 0
		elseif tonumber(c) then
			f = f + tonumber(c)
		else
			local lower = string.lower(c)
			local p = CHAR_PIECES[lower]
			local side = (c == lower) and BLACK or WHITE
			local s = r * 8 + f
			board[s] = p * side
			if p == KING then
				self.kingSq[side] = s
			end
			f = f + 1
		end
	end
	self.board = board
	self.side = (parts[2] == "b") and BLACK or WHITE
	local cr = parts[3] or "-"
	self.castle = {
		wk = string.find(cr, "K", 1, true) ~= nil,
		wq = string.find(cr, "Q", 1, true) ~= nil,
		bk = string.find(cr, "k", 1, true) ~= nil,
		bq = string.find(cr, "q", 1, true) ~= nil,
	}
	self.ep = nil
	if parts[4] and parts[4] ~= "-" then
		self.ep = Chess.squareFromName(parts[4])
	end
	self.halfmove = tonumber(parts[5] or "0") or 0
	self.fullmove = tonumber(parts[6] or "1") or 1
	self.undoStack = {}
	self.history = {} -- public move records: { move=, san= }
	self.keys = { self:positionKey() }
end

function Chess:fen()
	local rows = {}
	for r = 7, 0, -1 do
		local row, empty = "", 0
		for f = 0, 7 do
			local p = self.board[r * 8 + f]
			if p == 0 then
				empty = empty + 1
			else
				if empty > 0 then
					row = row .. tostring(empty)
					empty = 0
				end
				local ch = PIECE_CHARS[math.abs(p)]
				if p > 0 then
					ch = string.upper(ch)
				end
				row = row .. ch
			end
		end
		if empty > 0 then
			row = row .. tostring(empty)
		end
		rows[#rows + 1] = row
	end
	local cr = (self.castle.wk and "K" or "")
		.. (self.castle.wq and "Q" or "")
		.. (self.castle.bk and "k" or "")
		.. (self.castle.bq and "q" or "")
	if cr == "" then
		cr = "-"
	end
	return table.concat(rows, "/")
		.. " "
		.. (self.side == WHITE and "w" or "b")
		.. " "
		.. cr
		.. " "
		.. (self.ep and Chess.squareName(self.ep) or "-")
		.. " "
		.. tostring(self.halfmove)
		.. " "
		.. tostring(self.fullmove)
end

-- Key for threefold repetition (board, side, castling, en passant).
function Chess:positionKey()
	local parts = {}
	for i = 0, 63 do
		parts[i + 1] = tostring(self.board[i])
	end
	local c = self.castle
	parts[65] = (self.side == WHITE and "w" or "b")
		.. (c.wk and "K" or "")
		.. (c.wq and "Q" or "")
		.. (c.bk and "k" or "")
		.. (c.bq and "q" or "")
		.. (self.ep and tostring(self.ep) or "-")
	return table.concat(parts, ",")
end

-- ---------------------------------------------------------------------------
-- Attacks
-- ---------------------------------------------------------------------------

function Chess:isAttacked(s, by)
	local b = self.board
	local f, r = fileOf(s), rankOf(s)
	-- pawns of `by` sit one rank "behind" s from their own point of view
	local pr = r - by
	if pr >= 0 and pr < 8 then
		if f > 0 and b[pr * 8 + f - 1] == PAWN * by then
			return true
		end
		if f < 7 and b[pr * 8 + f + 1] == PAWN * by then
			return true
		end
	end
	for i = 1, 8 do
		local d = KNIGHT_D[i]
		local nf, nr = f + d[1], r + d[2]
		if onBoard(nf, nr) and b[nr * 8 + nf] == KNIGHT * by then
			return true
		end
	end
	for i = 1, 8 do
		local d = KING_D[i]
		local nf, nr = f + d[1], r + d[2]
		if onBoard(nf, nr) and b[nr * 8 + nf] == KING * by then
			return true
		end
	end
	for i = 1, 4 do
		local d = DIAG_D[i]
		local nf, nr = f + d[1], r + d[2]
		while onBoard(nf, nr) do
			local p = b[nr * 8 + nf]
			if p ~= 0 then
				if p == BISHOP * by or p == QUEEN * by then
					return true
				end
				break
			end
			nf, nr = nf + d[1], nr + d[2]
		end
	end
	for i = 1, 4 do
		local d = ORTHO_D[i]
		local nf, nr = f + d[1], r + d[2]
		while onBoard(nf, nr) do
			local p = b[nr * 8 + nf]
			if p ~= 0 then
				if p == ROOK * by or p == QUEEN * by then
					return true
				end
				break
			end
			nf, nr = nf + d[1], nr + d[2]
		end
	end
	return false
end

function Chess:inCheck(side)
	side = side or self.side
	return self:isAttacked(self.kingSq[side], -side)
end

-- ---------------------------------------------------------------------------
-- Move generation
-- ---------------------------------------------------------------------------

local function addMove(list, from, to, promo, flag, captured)
	list[#list + 1] = { from = from, to = to, promo = promo, flag = flag, captured = captured or 0 }
end

-- flags: nil normal, "double", "ep", "castleK", "castleQ"
function Chess:pseudoMoves(onlyFrom)
	local b, side = self.board, self.side
	local list = {}
	local lo, hi = 0, 63
	if onlyFrom then
		lo, hi = onlyFrom, onlyFrom
	end
	for s = lo, hi do
		local p = b[s]
		if p ~= 0 and sign(p) == side then
			local kind = math.abs(p)
			local f, r = fileOf(s), rankOf(s)
			if kind == PAWN then
				local nr = r + side
				local lastRank = (side == WHITE) and 7 or 0
				local startRank = (side == WHITE) and 1 or 6
				if nr >= 0 and nr < 8 then
					local t = nr * 8 + f
					if b[t] == 0 then
						if nr == lastRank then
							addMove(list, s, t, QUEEN)
							addMove(list, s, t, ROOK)
							addMove(list, s, t, BISHOP)
							addMove(list, s, t, KNIGHT)
						else
							addMove(list, s, t)
							if r == startRank and b[t + 8 * side] == 0 then
								addMove(list, s, t + 8 * side, nil, "double")
							end
						end
					end
					for df = -1, 1, 2 do
						local nf = f + df
						if nf >= 0 and nf < 8 then
							local t2 = nr * 8 + nf
							local q = b[t2]
							if q ~= 0 and sign(q) == -side then
								if nr == lastRank then
									addMove(list, s, t2, QUEEN, nil, q)
									addMove(list, s, t2, ROOK, nil, q)
									addMove(list, s, t2, BISHOP, nil, q)
									addMove(list, s, t2, KNIGHT, nil, q)
								else
									addMove(list, s, t2, nil, nil, q)
								end
							elseif t2 == self.ep then
								addMove(list, s, t2, nil, "ep", -side * PAWN)
							end
						end
					end
				end
			elseif kind == KNIGHT or kind == KING then
				local dirs = (kind == KNIGHT) and KNIGHT_D or KING_D
				for i = 1, 8 do
					local d = dirs[i]
					local nf, nr = f + d[1], r + d[2]
					if onBoard(nf, nr) then
						local t = nr * 8 + nf
						local q = b[t]
						if q == 0 or sign(q) == -side then
							addMove(list, s, t, nil, nil, q)
						end
					end
				end
				if kind == KING then
					self:castleMoves(list, s)
				end
			else
				local dirsets = {}
				if kind == BISHOP or kind == QUEEN then
					dirsets[#dirsets + 1] = DIAG_D
				end
				if kind == ROOK or kind == QUEEN then
					dirsets[#dirsets + 1] = ORTHO_D
				end
				for di = 1, #dirsets do
					local dirs = dirsets[di]
					for i = 1, 4 do
						local d = dirs[i]
						local nf, nr = f + d[1], r + d[2]
						while onBoard(nf, nr) do
							local t = nr * 8 + nf
							local q = b[t]
							if q == 0 then
								addMove(list, s, t)
							else
								if sign(q) == -side then
									addMove(list, s, t, nil, nil, q)
								end
								break
							end
							nf, nr = nf + d[1], nr + d[2]
						end
					end
				end
			end
		end
	end
	return list
end

function Chess:castleMoves(list, s)
	local b, side, c = self.board, self.side, self.castle
	local home = (side == WHITE) and 4 or 60
	if s ~= home then
		return
	end
	local kRight = (side == WHITE) and c.wk or c.bk
	local qRight = (side == WHITE) and c.wq or c.bq
	if not kRight and not qRight then
		return
	end
	if self:isAttacked(home, -side) then
		return
	end
	if kRight and b[home + 1] == 0 and b[home + 2] == 0 and b[home + 3] == ROOK * side then
		if not self:isAttacked(home + 1, -side) and not self:isAttacked(home + 2, -side) then
			addMove(list, home, home + 2, nil, "castleK")
		end
	end
	if qRight and b[home - 1] == 0 and b[home - 2] == 0 and b[home - 3] == 0 and b[home - 4] == ROOK * side then
		if not self:isAttacked(home - 1, -side) and not self:isAttacked(home - 2, -side) then
			addMove(list, home, home - 2, nil, "castleQ")
		end
	end
end

-- ---------------------------------------------------------------------------
-- Make / unmake (internal, no legality check)
-- ---------------------------------------------------------------------------

local CASTLE_SQ_RIGHTS = { [0] = "wq", [7] = "wk", [56] = "bq", [63] = "bk" }

function Chess:makeMove(m)
	local b, side = self.board, self.side
	local c = self.castle
	local u = {
		move = m,
		ep = self.ep,
		halfmove = self.halfmove,
		wk = c.wk,
		wq = c.wq,
		bk = c.bk,
		bq = c.bq,
		captured = 0,
		capSq = m.to,
	}
	local piece = b[m.from]
	local kind = math.abs(piece)

	if m.flag == "ep" then
		u.capSq = m.to - 8 * side
	end
	u.captured = b[u.capSq]
	b[u.capSq] = 0
	b[m.from] = 0
	b[m.to] = m.promo and (m.promo * side) or piece

	if m.flag == "castleK" then
		b[m.to - 1] = b[m.to + 1]
		b[m.to + 1] = 0
	elseif m.flag == "castleQ" then
		b[m.to + 1] = b[m.to - 2]
		b[m.to - 2] = 0
	end

	if kind == KING then
		self.kingSq[side] = m.to
		if side == WHITE then
			c.wk, c.wq = false, false
		else
			c.bk, c.bq = false, false
		end
	end
	local r1, r2 = CASTLE_SQ_RIGHTS[m.from], CASTLE_SQ_RIGHTS[m.to]
	if r1 then
		c[r1] = false
	end
	if r2 then
		c[r2] = false
	end

	self.ep = (m.flag == "double") and (m.from + 8 * side) or nil
	if kind == PAWN or u.captured ~= 0 then
		self.halfmove = 0
	else
		self.halfmove = self.halfmove + 1
	end
	if side == BLACK then
		self.fullmove = self.fullmove + 1
	end
	self.side = -side
	self.undoStack[#self.undoStack + 1] = u
end

function Chess:unmakeMove()
	local u = self.undoStack[#self.undoStack]
	if not u then
		return nil
	end
	self.undoStack[#self.undoStack] = nil
	local b = self.board
	local m = u.move
	local side = -self.side
	self.side = side
	local moved = b[m.to]
	if m.promo then
		moved = PAWN * side
	end
	b[m.from] = moved
	b[m.to] = 0
	b[u.capSq] = u.captured
	if m.flag == "castleK" then
		b[m.to + 1] = b[m.to - 1]
		b[m.to - 1] = 0
	elseif m.flag == "castleQ" then
		b[m.to - 2] = b[m.to + 1]
		b[m.to + 1] = 0
	end
	if math.abs(moved) == KING then
		self.kingSq[side] = m.from
	end
	local c = self.castle
	c.wk, c.wq, c.bk, c.bq = u.wk, u.wq, u.bk, u.bq
	self.ep = u.ep
	self.halfmove = u.halfmove
	if side == BLACK then
		self.fullmove = self.fullmove - 1
	end
	return m
end

-- ---------------------------------------------------------------------------
-- Legal moves
-- ---------------------------------------------------------------------------

function Chess:legalMoves(onlyFrom)
	local side = self.side
	local pseudo = self:pseudoMoves(onlyFrom)
	local legal = {}
	for i = 1, #pseudo do
		local m = pseudo[i]
		self:makeMove(m)
		if not self:isAttacked(self.kingSq[side], -side) then
			legal[#legal + 1] = m
		end
		self:unmakeMove()
	end
	return legal
end

-- Target squares for the piece on `from` (for highlighting in the UI).
function Chess:targetsFrom(from)
	local seen, out = {}, {}
	local moves = self:legalMoves(from)
	for i = 1, #moves do
		local t = moves[i].to
		if not seen[t] then
			seen[t] = true
			out[#out + 1] = t
		end
	end
	return out
end

function Chess:perft(depth)
	if depth == 0 then
		return 1
	end
	local moves = self:legalMoves()
	if depth == 1 then
		return #moves
	end
	local n = 0
	for i = 1, #moves do
		self:makeMove(moves[i])
		n = n + self:perft(depth - 1)
		self:unmakeMove()
	end
	return n
end

-- ---------------------------------------------------------------------------
-- Game status
-- ---------------------------------------------------------------------------

function Chess:insufficientMaterial()
	local minors, bishopColors = {}, {}
	local count = 0
	for s = 0, 63 do
		local p = self.board[s]
		local k = math.abs(p)
		if p ~= 0 and k ~= KING then
			if k == PAWN or k == ROOK or k == QUEEN then
				return false
			end
			count = count + 1
			minors[#minors + 1] = k
			if k == BISHOP then
				bishopColors[#bishopColors + 1] = (fileOf(s) + rankOf(s)) % 2
			end
		end
	end
	if count <= 1 then
		return true
	end
	-- only bishops, all on the same colour
	if #bishopColors == count then
		for i = 2, #bishopColors do
			if bishopColors[i] ~= bishopColors[1] then
				return false
			end
		end
		return true
	end
	return false
end

function Chess:repetitionCount()
	local key = self.keys[#self.keys]
	local n = 0
	for i = 1, #self.keys do
		if self.keys[i] == key then
			n = n + 1
		end
	end
	return n
end

-- Returns status, winner.
-- status: "playing" | "checkmate" | "stalemate" | "fifty" | "repetition" | "material"
-- winner: Chess.WHITE / Chess.BLACK for checkmate, 0 for draws, nil while playing.
function Chess:status()
	local moves = self:legalMoves()
	if #moves == 0 then
		if self:inCheck() then
			return "checkmate", -self.side
		end
		return "stalemate", 0
	end
	if self.halfmove >= 100 then
		return "fifty", 0
	end
	if self:repetitionCount() >= 3 then
		return "repetition", 0
	end
	if self:insufficientMaterial() then
		return "material", 0
	end
	return "playing", nil
end

-- ---------------------------------------------------------------------------
-- SAN
-- ---------------------------------------------------------------------------

function Chess:san(m, legal)
	legal = legal or self:legalMoves()
	local s
	if m.flag == "castleK" then
		s = "O-O"
	elseif m.flag == "castleQ" then
		s = "O-O-O"
	else
		local kind = math.abs(self.board[m.from])
		local capture = m.captured ~= 0
		s = SAN_LETTER[kind]
		if kind == PAWN then
			if capture then
				s = string.sub(FILES, fileOf(m.from) + 1, fileOf(m.from) + 1)
			end
		else
			local sameFile, sameRank, ambiguous = false, false, false
			for i = 1, #legal do
				local o = legal[i]
				if o.to == m.to and o.from ~= m.from and math.abs(self.board[o.from]) == kind then
					ambiguous = true
					if fileOf(o.from) == fileOf(m.from) then
						sameFile = true
					end
					if rankOf(o.from) == rankOf(m.from) then
						sameRank = true
					end
				end
			end
			if ambiguous then
				local from = Chess.squareName(m.from)
				if not sameFile then
					s = s .. string.sub(from, 1, 1)
				elseif not sameRank then
					s = s .. string.sub(from, 2, 2)
				else
					s = s .. from
				end
			end
		end
		if capture then
			s = s .. "x"
		end
		s = s .. Chess.squareName(m.to)
		if m.promo then
			s = s .. "=" .. SAN_LETTER[m.promo]
		end
	end
	self:makeMove(m)
	if self:inCheck() then
		if #self:legalMoves() == 0 then
			s = s .. "#"
		else
			s = s .. "+"
		end
	end
	self:unmakeMove()
	return s
end

-- ---------------------------------------------------------------------------
-- Public play API
-- ---------------------------------------------------------------------------

-- Find the legal move from->to (promo defaults to queen). Returns move or nil.
function Chess:findMove(from, to, promo)
	local moves = self:legalMoves(from)
	for i = 1, #moves do
		local m = moves[i]
		if m.to == to and (m.promo == nil or m.promo == (promo or QUEEN)) then
			return m
		end
	end
	return nil
end

-- True when from->to is a pawn move that needs a promotion choice.
function Chess:isPromotion(from, to)
	local moves = self:legalMoves(from)
	for i = 1, #moves do
		if moves[i].to == to and moves[i].promo then
			return true
		end
	end
	return false
end

-- Play a move by squares. Returns the move record { move=, san= } or nil.
function Chess:play(from, to, promo)
	local m = self:findMove(from, to, promo)
	if not m then
		return nil
	end
	return self:playMove(m)
end

function Chess:playMove(m)
	local rec = { move = m, san = self:san(m) }
	self:makeMove(m)
	self.history[#self.history + 1] = rec
	self.keys[#self.keys + 1] = self:positionKey()
	return rec
end

-- Play a move given in UCI form, e.g. "e2e4" or "e7e8q".
function Chess:playUci(uci)
	local from = Chess.squareFromName(string.sub(uci, 1, 2))
	local to = Chess.squareFromName(string.sub(uci, 3, 4))
	local pc = string.sub(uci, 5, 5)
	local promo = nil
	if pc ~= "" then
		promo = CHAR_PIECES[pc]
	end
	return self:play(from, to, promo)
end

function Chess:undo()
	if #self.history == 0 then
		return nil
	end
	self.history[#self.history] = nil
	self.keys[#self.keys] = nil
	return self:unmakeMove()
end

function Chess:lastMove()
	local rec = self.history[#self.history]
	return rec and rec.move or nil
end

-- ---------------------------------------------------------------------------
-- AI: negamax + alpha-beta + quiescence, material and piece-square tables
-- ---------------------------------------------------------------------------

local VALUE = { 100, 320, 330, 500, 900, 0 }

-- Piece-square tables from white's point of view, index = sq (a1 = 1st entry).
local PST = {
	[PAWN] = {
		0, 0, 0, 0, 0, 0, 0, 0,
		5, 10, 10, -20, -20, 10, 10, 5,
		5, -5, -10, 0, 0, -10, -5, 5,
		0, 0, 0, 20, 20, 0, 0, 0,
		5, 5, 10, 25, 25, 10, 5, 5,
		10, 10, 20, 30, 30, 20, 10, 10,
		50, 50, 50, 50, 50, 50, 50, 50,
		0, 0, 0, 0, 0, 0, 0, 0,
	},
	[KNIGHT] = {
		-50, -40, -30, -30, -30, -30, -40, -50,
		-40, -20, 0, 5, 5, 0, -20, -40,
		-30, 5, 10, 15, 15, 10, 5, -30,
		-30, 0, 15, 20, 20, 15, 0, -30,
		-30, 5, 15, 20, 20, 15, 5, -30,
		-30, 0, 10, 15, 15, 10, 0, -30,
		-40, -20, 0, 0, 0, 0, -20, -40,
		-50, -40, -30, -30, -30, -30, -40, -50,
	},
	[BISHOP] = {
		-20, -10, -10, -10, -10, -10, -10, -20,
		-10, 5, 0, 0, 0, 0, 5, -10,
		-10, 10, 10, 10, 10, 10, 10, -10,
		-10, 0, 10, 10, 10, 10, 0, -10,
		-10, 5, 5, 10, 10, 5, 5, -10,
		-10, 0, 5, 10, 10, 5, 0, -10,
		-10, 0, 0, 0, 0, 0, 0, -10,
		-20, -10, -10, -10, -10, -10, -10, -20,
	},
	[ROOK] = {
		0, 0, 0, 5, 5, 0, 0, 0,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		5, 10, 10, 10, 10, 10, 10, 5,
		0, 0, 0, 0, 0, 0, 0, 0,
	},
	[QUEEN] = {
		-20, -10, -10, -5, -5, -10, -10, -20,
		-10, 0, 5, 0, 0, 0, 0, -10,
		-10, 5, 5, 5, 5, 5, 0, -10,
		0, 0, 5, 5, 5, 5, 0, -5,
		-5, 0, 5, 5, 5, 5, 0, -5,
		-10, 0, 5, 5, 5, 5, 0, -10,
		-10, 0, 0, 0, 0, 0, 0, -10,
		-20, -10, -10, -5, -5, -10, -10, -20,
	},
	[KING] = {
		20, 30, 10, 0, 0, 10, 30, 20,
		20, 20, 0, 0, 0, 0, 20, 20,
		-10, -20, -20, -20, -20, -20, -20, -10,
		-20, -30, -30, -40, -40, -30, -30, -20,
		-30, -40, -40, -50, -50, -40, -40, -30,
		-30, -40, -40, -50, -50, -40, -40, -30,
		-30, -40, -40, -50, -50, -40, -40, -30,
		-30, -40, -40, -50, -50, -40, -40, -30,
	},
}

-- Static evaluation from the side to move's point of view.
function Chess:evaluate()
	local b = self.board
	local score = 0
	for s = 0, 63 do
		local p = b[s]
		if p ~= 0 then
			local k = math.abs(p)
			if p > 0 then
				score = score + VALUE[k] + PST[k][s + 1]
			else
				-- mirror the square vertically for black
				local ms = (7 - rankOf(s)) * 8 + fileOf(s)
				score = score - VALUE[k] - PST[k][ms + 1]
			end
		end
	end
	return score * self.side
end

local MATE = 100000

local function orderMoves(moves)
	for i = 1, #moves do
		local m = moves[i]
		local v = 0
		if m.captured ~= 0 then
			v = 10 * VALUE[math.abs(m.captured)] + 1000
		end
		if m.promo then
			v = v + VALUE[m.promo]
		end
		m.order = v
	end
	table.sort(moves, function(a, b)
		return a.order > b.order
	end)
end

function Chess:quiesce(alpha, beta, budget)
	local stand = self:evaluate()
	if stand >= beta then
		return beta
	end
	if stand > alpha then
		alpha = stand
	end
	if budget <= 0 then
		return alpha
	end
	local side = self.side
	local moves = self:pseudoMoves()
	local caps = {}
	for i = 1, #moves do
		if moves[i].captured ~= 0 then
			caps[#caps + 1] = moves[i]
		end
	end
	orderMoves(caps)
	for i = 1, #caps do
		self:makeMove(caps[i])
		if not self:isAttacked(self.kingSq[side], -side) then
			local score = -self:quiesce(-beta, -alpha, budget - 1)
			self:unmakeMove()
			if score >= beta then
				return beta
			end
			if score > alpha then
				alpha = score
			end
		else
			self:unmakeMove()
		end
	end
	return alpha
end

function Chess:negamax(depth, alpha, beta, ply)
	if depth == 0 then
		return self:quiesce(alpha, beta, 4)
	end
	local side = self.side
	local moves = self:pseudoMoves()
	orderMoves(moves)
	local any = false
	for i = 1, #moves do
		self:makeMove(moves[i])
		if not self:isAttacked(self.kingSq[side], -side) then
			any = true
			local score = -self:negamax(depth - 1, -beta, -alpha, ply + 1)
			self:unmakeMove()
			if score >= beta then
				return beta
			end
			if score > alpha then
				alpha = score
			end
		else
			self:unmakeMove()
		end
	end
	if not any then
		if self:inCheck() then
			return -MATE + ply
		end
		return 0
	end
	return alpha
end

-- Pick a move for the side to move. `depth` 1..4. `randomness` (centipawns)
-- adds noise to root scores so easy levels make human-like mistakes.
-- `rand` is an optional function(n) -> 1..n (defaults to math.random).
function Chess:bestMove(depth, randomness, rand)
	depth = depth or 3
	randomness = randomness or 0
	rand = rand or math.random
	local moves = self:legalMoves()
	if #moves == 0 then
		return nil
	end
	orderMoves(moves)
	local best, bestScore = nil, -math.huge
	for i = 1, #moves do
		local m = moves[i]
		self:makeMove(m)
		local score = -self:negamax(depth - 1, -MATE - 1, MATE + 1, 1)
		self:unmakeMove()
		if randomness > 0 then
			score = score + rand(randomness * 2 + 1) - randomness - 1
		end
		if score > bestScore then
			bestScore = score
			best = m
		end
	end
	return best, bestScore
end

return Chess
