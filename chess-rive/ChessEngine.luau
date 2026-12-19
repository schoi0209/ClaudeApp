-- ChessEngine: the complete rules of chess plus a small alpha-beta AI.
--
-- Pure Luau with no Rive APIs, so it is unit tested headless by
-- ChessEngine_test.luau (`rive . --test`) and shared by the board script.
--
-- Squares are 0..63: a1 = 0, h1 = 7, a8 = 56, h8 = 63 (sq = rank * 8 + file).
-- Pieces are signed integers: + white, - black. 1 P, 2 N, 3 B, 4 R, 5 Q, 6 K.

local Chess = {}

Chess.PAWN = 1
Chess.KNIGHT = 2
Chess.BISHOP = 3
Chess.ROOK = 4
Chess.QUEEN = 5
Chess.KING = 6
Chess.WHITE = 1
Chess.BLACK = -1
Chess.START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

local PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING = 1, 2, 3, 4, 5, 6
local WHITE, BLACK = 1, -1

-- flag: '' normal, 'double', 'ep', 'castleK', 'castleQ'. promo: 0 for none.
export type Move = {
	from: number,
	to: number,
	promo: number,
	flag: string,
	captured: number,
	order: number,
}

export type MoveRecord = { move: Move, san: string }

type Undo = {
	move: Move,
	ep: number,
	halfmove: number,
	wk: boolean,
	wq: boolean,
	bk: boolean,
	bq: boolean,
	captured: number,
	capSq: number,
}

-- ep is -1 when there is no en passant square.
export type Game = {
	board: { [number]: number },
	side: number,
	wk: boolean,
	wq: boolean,
	bk: boolean,
	bq: boolean,
	ep: number,
	halfmove: number,
	fullmove: number,
	whiteKing: number,
	blackKing: number,
	undoStack: { Undo },
	history: { MoveRecord },
	keys: { string },
}

-- An AI search that runs a few root moves at a time, so a frame never stalls.
export type Search = {
	moves: { Move },
	index: number,
	depth: number,
	randomness: number,
	best: Move?,
	bestScore: number,
}

local KNIGHT_D: { { number } } = { { 1, 2 }, { 2, 1 }, { 2, -1 }, { 1, -2 }, { -1, -2 }, { -2, -1 }, { -2, 1 }, { -1, 2 } }
local KING_D: { { number } } = { { 1, 0 }, { 1, 1 }, { 0, 1 }, { -1, 1 }, { -1, 0 }, { -1, -1 }, { 0, -1 }, { 1, -1 } }
local DIAG_D: { { number } } = { { 1, 1 }, { 1, -1 }, { -1, 1 }, { -1, -1 } }
local ORTHO_D: { { number } } = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }

local PIECE_CHARS = { 'p', 'n', 'b', 'r', 'q', 'k' }
local SAN_LETTER = { '', 'N', 'B', 'R', 'Q', 'K' }
local FILES = 'abcdefgh'

local function charToPiece(c: string): number
	if c == 'p' then
		return PAWN
	elseif c == 'n' then
		return KNIGHT
	elseif c == 'b' then
		return BISHOP
	elseif c == 'r' then
		return ROOK
	elseif c == 'q' then
		return QUEEN
	elseif c == 'k' then
		return KING
	end
	return 0
end

local function fileOf(s: number): number
	return s % 8
end
local function rankOf(s: number): number
	return math.floor(s / 8)
end
local function onBoard(f: number, r: number): boolean
	return f >= 0 and f < 8 and r >= 0 and r < 8
end
local function sign(p: number): number
	if p > 0 then
		return 1
	elseif p < 0 then
		return -1
	end
	return 0
end

Chess.fileOf = fileOf
Chess.rankOf = rankOf

function Chess.squareName(s: number): string
	local f = fileOf(s)
	return string.sub(FILES, f + 1, f + 1) .. tostring(rankOf(s) + 1)
end

function Chess.squareFromName(name: string): number
	local f = string.find(FILES, string.sub(name, 1, 1), 1, true)
	local r = tonumber(string.sub(name, 2, 2))
	if f == nil or r == nil then
		return -1
	end
	return (r - 1) * 8 + (f - 1)
end

function Chess.kingSquare(g: Game, side: number): number
	return if side == WHITE then g.whiteKing else g.blackKing
end

-- ---------------------------------------------------------------------------
-- Construction / FEN
-- ---------------------------------------------------------------------------

function Chess.load(g: Game, fen: string)
	local parts: { string } = {}
	for token in string.gmatch(fen, '%S+') do
		table.insert(parts, token)
	end
	local board: { [number]: number } = {}
	for i = 0, 63 do
		board[i] = 0
	end
	g.whiteKing, g.blackKing = -1, -1
	local r, f = 7, 0
	local placement = parts[1] or ''
	for i = 1, #placement do
		local c = string.sub(placement, i, i)
		local n = tonumber(c)
		if c == '/' then
			r -= 1
			f = 0
		elseif n ~= nil then
			f += n
		else
			local lower = string.lower(c)
			local p = charToPiece(lower)
			local side = if c == lower then BLACK else WHITE
			local s = r * 8 + f
			board[s] = p * side
			if p == KING then
				if side == WHITE then
					g.whiteKing = s
				else
					g.blackKing = s
				end
			end
			f += 1
		end
	end
	g.board = board
	g.side = if parts[2] == 'b' then BLACK else WHITE
	local cr = parts[3] or '-'
	g.wk = string.find(cr, 'K', 1, true) ~= nil
	g.wq = string.find(cr, 'Q', 1, true) ~= nil
	g.bk = string.find(cr, 'k', 1, true) ~= nil
	g.bq = string.find(cr, 'q', 1, true) ~= nil
	g.ep = -1
	if parts[4] ~= nil and parts[4] ~= '-' then
		g.ep = Chess.squareFromName(parts[4])
	end
	g.halfmove = tonumber(parts[5] or '0') or 0
	g.fullmove = tonumber(parts[6] or '1') or 1
	g.undoStack = {}
	g.history = {}
	g.keys = { Chess.positionKey(g) }
end

function Chess.new(fen: string?): Game
	local g: Game = {
		board = {},
		side = WHITE,
		wk = false,
		wq = false,
		bk = false,
		bq = false,
		ep = -1,
		halfmove = 0,
		fullmove = 1,
		whiteKing = -1,
		blackKing = -1,
		undoStack = {},
		history = {},
		keys = {},
	}
	Chess.load(g, fen or Chess.START_FEN)
	return g
end

function Chess.fen(g: Game): string
	local rows: { string } = {}
	for r = 7, 0, -1 do
		local row, empty = '', 0
		for f = 0, 7 do
			local p = g.board[r * 8 + f]
			if p == 0 then
				empty += 1
			else
				if empty > 0 then
					row ..= tostring(empty)
					empty = 0
				end
				local ch = PIECE_CHARS[math.abs(p)]
				if p > 0 then
					ch = string.upper(ch)
				end
				row ..= ch
			end
		end
		if empty > 0 then
			row ..= tostring(empty)
		end
		table.insert(rows, row)
	end
	local cr = (if g.wk then 'K' else '')
		.. (if g.wq then 'Q' else '')
		.. (if g.bk then 'k' else '')
		.. (if g.bq then 'q' else '')
	if cr == '' then
		cr = '-'
	end
	return table.concat(rows, '/')
		.. ' '
		.. (if g.side == WHITE then 'w' else 'b')
		.. ' '
		.. cr
		.. ' '
		.. (if g.ep >= 0 then Chess.squareName(g.ep) else '-')
		.. ' '
		.. tostring(g.halfmove)
		.. ' '
		.. tostring(g.fullmove)
end

-- Key for threefold repetition: board, side, castling rights, en passant.
function Chess.positionKey(g: Game): string
	local parts: { string } = {}
	for i = 0, 63 do
		parts[i + 1] = tostring(g.board[i])
	end
	parts[65] = (if g.side == WHITE then 'w' else 'b')
		.. (if g.wk then 'K' else '')
		.. (if g.wq then 'Q' else '')
		.. (if g.bk then 'k' else '')
		.. (if g.bq then 'q' else '')
		.. tostring(g.ep)
	return table.concat(parts, ',')
end

-- ---------------------------------------------------------------------------
-- Attacks
-- ---------------------------------------------------------------------------

local function rayHits(b: { [number]: number }, f: number, r: number, dirs: { { number } }, a: number, q: number): boolean
	for i = 1, #dirs do
		local d = dirs[i]
		local nf, nr = f + d[1], r + d[2]
		while onBoard(nf, nr) do
			local p = b[nr * 8 + nf]
			if p ~= 0 then
				if p == a or p == q then
					return true
				end
				break
			end
			nf += d[1]
			nr += d[2]
		end
	end
	return false
end

function Chess.isAttacked(g: Game, s: number, by: number): boolean
	local b = g.board
	local f, r = fileOf(s), rankOf(s)
	-- pawns of `by` attack s from one rank behind it, from their side's view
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
	if rayHits(b, f, r, DIAG_D, BISHOP * by, QUEEN * by) then
		return true
	end
	return rayHits(b, f, r, ORTHO_D, ROOK * by, QUEEN * by)
end

function Chess.inCheck(g: Game, side: number?): boolean
	local s = side or g.side
	return Chess.isAttacked(g, Chess.kingSquare(g, s), -s)
end

-- ---------------------------------------------------------------------------
-- Move generation
-- ---------------------------------------------------------------------------

local function addMove(list: { Move }, from: number, to: number, promo: number, flag: string, captured: number)
	table.insert(list, { from = from, to = to, promo = promo, flag = flag, captured = captured, order = 0 })
end

local function addPawnMove(list: { Move }, from: number, to: number, captured: number, promoting: boolean)
	if promoting then
		addMove(list, from, to, QUEEN, '', captured)
		addMove(list, from, to, ROOK, '', captured)
		addMove(list, from, to, BISHOP, '', captured)
		addMove(list, from, to, KNIGHT, '', captured)
	else
		addMove(list, from, to, 0, '', captured)
	end
end

local function castleMoves(g: Game, list: { Move }, s: number)
	local b, side = g.board, g.side
	local home = if side == WHITE then 4 else 60
	if s ~= home then
		return
	end
	local kRight = if side == WHITE then g.wk else g.bk
	local qRight = if side == WHITE then g.wq else g.bq
	if not kRight and not qRight then
		return
	end
	if Chess.isAttacked(g, home, -side) then
		return
	end
	if kRight and b[home + 1] == 0 and b[home + 2] == 0 and b[home + 3] == ROOK * side then
		if not Chess.isAttacked(g, home + 1, -side) and not Chess.isAttacked(g, home + 2, -side) then
			addMove(list, home, home + 2, 0, 'castleK', 0)
		end
	end
	if
		qRight
		and b[home - 1] == 0
		and b[home - 2] == 0
		and b[home - 3] == 0
		and b[home - 4] == ROOK * side
	then
		if not Chess.isAttacked(g, home - 1, -side) and not Chess.isAttacked(g, home - 2, -side) then
			addMove(list, home, home - 2, 0, 'castleQ', 0)
		end
	end
end

local function slide(b: { [number]: number }, list: { Move }, s: number, side: number, dirs: { { number } })
	local f, r = fileOf(s), rankOf(s)
	for i = 1, #dirs do
		local d = dirs[i]
		local nf, nr = f + d[1], r + d[2]
		while onBoard(nf, nr) do
			local t = nr * 8 + nf
			local q = b[t]
			if q == 0 then
				addMove(list, s, t, 0, '', 0)
			else
				if sign(q) == -side then
					addMove(list, s, t, 0, '', q)
				end
				break
			end
			nf += d[1]
			nr += d[2]
		end
	end
end

-- Pseudo-legal moves for the side to move (may leave the king in check).
-- onlyFrom restricts generation to one square; pass -1 for all.
function Chess.pseudoMoves(g: Game, onlyFrom: number): { Move }
	local b, side = g.board, g.side
	local list: { Move } = {}
	local lo, hi = 0, 63
	if onlyFrom >= 0 then
		lo, hi = onlyFrom, onlyFrom
	end
	for s = lo, hi do
		local p = b[s]
		if p ~= 0 and sign(p) == side then
			local kind = math.abs(p)
			local f, r = fileOf(s), rankOf(s)
			if kind == PAWN then
				local nr = r + side
				local lastRank = if side == WHITE then 7 else 0
				local startRank = if side == WHITE then 1 else 6
				if nr >= 0 and nr < 8 then
					local t = nr * 8 + f
					if b[t] == 0 then
						addPawnMove(list, s, t, 0, nr == lastRank)
						if r == startRank and b[t + 8 * side] == 0 then
							addMove(list, s, t + 8 * side, 0, 'double', 0)
						end
					end
					for df = -1, 1, 2 do
						local nf = f + df
						if nf >= 0 and nf < 8 then
							local t2 = nr * 8 + nf
							local q = b[t2]
							if q ~= 0 and sign(q) == -side then
								addPawnMove(list, s, t2, q, nr == lastRank)
							elseif t2 == g.ep then
								addMove(list, s, t2, 0, 'ep', -side * PAWN)
							end
						end
					end
				end
			elseif kind == KNIGHT or kind == KING then
				local dirs = if kind == KNIGHT then KNIGHT_D else KING_D
				for i = 1, 8 do
					local d = dirs[i]
					local nf, nr = f + d[1], r + d[2]
					if onBoard(nf, nr) then
						local t = nr * 8 + nf
						local q = b[t]
						if q == 0 or sign(q) == -side then
							addMove(list, s, t, 0, '', q)
						end
					end
				end
				if kind == KING then
					castleMoves(g, list, s)
				end
			else
				if kind == BISHOP or kind == QUEEN then
					slide(b, list, s, side, DIAG_D)
				end
				if kind == ROOK or kind == QUEEN then
					slide(b, list, s, side, ORTHO_D)
				end
			end
		end
	end
	return list
end

-- ---------------------------------------------------------------------------
-- Make / unmake (no legality check)
-- ---------------------------------------------------------------------------

local function clearRightsAt(g: Game, s: number)
	if s == 0 then
		g.wq = false
	elseif s == 7 then
		g.wk = false
	elseif s == 56 then
		g.bq = false
	elseif s == 63 then
		g.bk = false
	end
end

function Chess.makeMove(g: Game, m: Move)
	local b, side = g.board, g.side
	local u: Undo = {
		move = m,
		ep = g.ep,
		halfmove = g.halfmove,
		wk = g.wk,
		wq = g.wq,
		bk = g.bk,
		bq = g.bq,
		captured = 0,
		capSq = m.to,
	}
	local piece = b[m.from]
	local kind = math.abs(piece)

	if m.flag == 'ep' then
		u.capSq = m.to - 8 * side
	end
	u.captured = b[u.capSq]
	b[u.capSq] = 0
	b[m.from] = 0
	b[m.to] = if m.promo ~= 0 then m.promo * side else piece

	if m.flag == 'castleK' then
		b[m.to - 1] = b[m.to + 1]
		b[m.to + 1] = 0
	elseif m.flag == 'castleQ' then
		b[m.to + 1] = b[m.to - 2]
		b[m.to - 2] = 0
	end

	if kind == KING then
		if side == WHITE then
			g.whiteKing = m.to
			g.wk, g.wq = false, false
		else
			g.blackKing = m.to
			g.bk, g.bq = false, false
		end
	end
	clearRightsAt(g, m.from)
	clearRightsAt(g, m.to)

	g.ep = if m.flag == 'double' then m.from + 8 * side else -1
	if kind == PAWN or u.captured ~= 0 then
		g.halfmove = 0
	else
		g.halfmove += 1
	end
	if side == BLACK then
		g.fullmove += 1
	end
	g.side = -side
	table.insert(g.undoStack, u)
end

function Chess.unmakeMove(g: Game): Move?
	local n = #g.undoStack
	if n == 0 then
		return nil
	end
	local u = g.undoStack[n]
	g.undoStack[n] = nil
	local b = g.board
	local m = u.move
	local side = -g.side
	g.side = side
	local moved = b[m.to]
	if m.promo ~= 0 then
		moved = PAWN * side
	end
	b[m.from] = moved
	b[m.to] = 0
	b[u.capSq] = u.captured
	if m.flag == 'castleK' then
		b[m.to + 1] = b[m.to - 1]
		b[m.to - 1] = 0
	elseif m.flag == 'castleQ' then
		b[m.to - 2] = b[m.to + 1]
		b[m.to + 1] = 0
	end
	if math.abs(moved) == KING then
		if side == WHITE then
			g.whiteKing = m.from
		else
			g.blackKing = m.from
		end
	end
	g.wk, g.wq, g.bk, g.bq = u.wk, u.wq, u.bk, u.bq
	g.ep = u.ep
	g.halfmove = u.halfmove
	if side == BLACK then
		g.fullmove -= 1
	end
	return m
end

-- ---------------------------------------------------------------------------
-- Legal moves
-- ---------------------------------------------------------------------------

-- Legal moves for the side to move; onlyFrom restricts to one square (-1 all).
function Chess.legalMoves(g: Game, onlyFrom: number?): { Move }
	local side = g.side
	local pseudo = Chess.pseudoMoves(g, onlyFrom or -1)
	local legal: { Move } = {}
	for i = 1, #pseudo do
		local m = pseudo[i]
		Chess.makeMove(g, m)
		if not Chess.isAttacked(g, Chess.kingSquare(g, side), -side) then
			table.insert(legal, m)
		end
		Chess.unmakeMove(g)
	end
	return legal
end

-- Distinct target squares for the piece on `from`, for highlighting.
function Chess.targetsFrom(g: Game, from: number): { number }
	local seen: { [number]: boolean } = {}
	local out: { number } = {}
	local moves = Chess.legalMoves(g, from)
	for i = 1, #moves do
		local t = moves[i].to
		if not seen[t] then
			seen[t] = true
			table.insert(out, t)
		end
	end
	return out
end

function Chess.perft(g: Game, depth: number): number
	if depth == 0 then
		return 1
	end
	local moves = Chess.legalMoves(g)
	if depth == 1 then
		return #moves
	end
	local n = 0
	for i = 1, #moves do
		Chess.makeMove(g, moves[i])
		n += Chess.perft(g, depth - 1)
		Chess.unmakeMove(g)
	end
	return n
end

-- ---------------------------------------------------------------------------
-- Game status
-- ---------------------------------------------------------------------------

function Chess.insufficientMaterial(g: Game): boolean
	local count = 0
	local bishopColors: { number } = {}
	for s = 0, 63 do
		local p = g.board[s]
		local k = math.abs(p)
		if p ~= 0 and k ~= KING then
			if k == PAWN or k == ROOK or k == QUEEN then
				return false
			end
			count += 1
			if k == BISHOP then
				table.insert(bishopColors, (fileOf(s) + rankOf(s)) % 2)
			end
		end
	end
	if count <= 1 then
		return true
	end
	-- only bishops left, all on squares of one colour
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

function Chess.repetitionCount(g: Game): number
	local key = g.keys[#g.keys]
	local n = 0
	for i = 1, #g.keys do
		if g.keys[i] == key then
			n += 1
		end
	end
	return n
end

-- Returns status and winner.
-- status: 'playing' | 'checkmate' | 'stalemate' | 'fifty' | 'repetition' | 'material'
-- winner: Chess.WHITE or Chess.BLACK for checkmate, 0 otherwise.
function Chess.status(g: Game): (string, number)
	local moves = Chess.legalMoves(g)
	if #moves == 0 then
		if Chess.inCheck(g) then
			return 'checkmate', -g.side
		end
		return 'stalemate', 0
	end
	if g.halfmove >= 100 then
		return 'fifty', 0
	end
	if Chess.repetitionCount(g) >= 3 then
		return 'repetition', 0
	end
	if Chess.insufficientMaterial(g) then
		return 'material', 0
	end
	return 'playing', 0
end

-- ---------------------------------------------------------------------------
-- SAN
-- ---------------------------------------------------------------------------

function Chess.san(g: Game, m: Move, legal: { Move }?): string
	local all = legal or Chess.legalMoves(g)
	local s: string
	if m.flag == 'castleK' then
		s = 'O-O'
	elseif m.flag == 'castleQ' then
		s = 'O-O-O'
	else
		local kind = math.abs(g.board[m.from])
		local capture = m.captured ~= 0
		s = SAN_LETTER[kind]
		if kind == PAWN then
			if capture then
				s = string.sub(FILES, fileOf(m.from) + 1, fileOf(m.from) + 1)
			end
		else
			local sameFile, sameRank, ambiguous = false, false, false
			for i = 1, #all do
				local o = all[i]
				if o.to == m.to and o.from ~= m.from and math.abs(g.board[o.from]) == kind then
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
					s ..= string.sub(from, 1, 1)
				elseif not sameRank then
					s ..= string.sub(from, 2, 2)
				else
					s ..= from
				end
			end
		end
		if capture then
			s ..= 'x'
		end
		s ..= Chess.squareName(m.to)
		if m.promo ~= 0 then
			s ..= '=' .. SAN_LETTER[m.promo]
		end
	end
	Chess.makeMove(g, m)
	if Chess.inCheck(g) then
		s ..= if #Chess.legalMoves(g) == 0 then '#' else '+'
	end
	Chess.unmakeMove(g)
	return s
end

-- ---------------------------------------------------------------------------
-- Play API
-- ---------------------------------------------------------------------------

-- The legal move from -> to, or nil. promo defaults to a queen.
function Chess.findMove(g: Game, from: number, to: number, promo: number?): Move?
	local want = promo or QUEEN
	local moves = Chess.legalMoves(g, from)
	for i = 1, #moves do
		local m = moves[i]
		if m.to == to and (m.promo == 0 or m.promo == want) then
			return m
		end
	end
	return nil
end

-- True when from -> to is a pawn move that needs a promotion choice.
function Chess.isPromotion(g: Game, from: number, to: number): boolean
	local moves = Chess.legalMoves(g, from)
	for i = 1, #moves do
		if moves[i].to == to and moves[i].promo ~= 0 then
			return true
		end
	end
	return false
end

function Chess.playMove(g: Game, m: Move): MoveRecord
	local rec: MoveRecord = { move = m, san = Chess.san(g, m) }
	Chess.makeMove(g, m)
	table.insert(g.history, rec)
	table.insert(g.keys, Chess.positionKey(g))
	return rec
end

-- Plays from -> to if legal. Returns the record, or nil.
function Chess.play(g: Game, from: number, to: number, promo: number?): MoveRecord?
	local m = Chess.findMove(g, from, to, promo)
	if m == nil then
		return nil
	end
	return Chess.playMove(g, m)
end

-- Plays a move in UCI form, e.g. 'e2e4' or 'e7e8q'.
function Chess.playUci(g: Game, uci: string): MoveRecord?
	local from = Chess.squareFromName(string.sub(uci, 1, 2))
	local to = Chess.squareFromName(string.sub(uci, 3, 4))
	local pc = string.sub(uci, 5, 5)
	local promo: number? = nil
	if pc ~= '' then
		promo = charToPiece(pc)
	end
	return Chess.play(g, from, to, promo)
end

function Chess.undo(g: Game): Move?
	local n = #g.history
	if n == 0 then
		return nil
	end
	g.history[n] = nil
	g.keys[#g.keys] = nil
	return Chess.unmakeMove(g)
end

function Chess.lastMove(g: Game): Move?
	local rec = g.history[#g.history]
	return if rec then rec.move else nil
end

-- Moves so far in numbered SAN: '1. e4 e5 2. Nf3'.
function Chess.moveText(g: Game): string
	local parts: { string } = {}
	local startSide = g.side
	if #g.history % 2 == 1 then
		startSide = -startSide
	end
	local moveNo = g.fullmove - math.floor((#g.history + (if startSide == BLACK then 1 else 0)) / 2)
	local side = startSide
	for i = 1, #g.history do
		if side == WHITE then
			table.insert(parts, tostring(moveNo) .. '. ' .. g.history[i].san)
		else
			if i == 1 then
				table.insert(parts, tostring(moveNo) .. '... ' .. g.history[i].san)
			else
				table.insert(parts, g.history[i].san)
			end
			moveNo += 1
		end
		side = -side
	end
	return table.concat(parts, ' ')
end

-- ---------------------------------------------------------------------------
-- AI: negamax with alpha-beta, quiescence, material + piece-square tables
-- ---------------------------------------------------------------------------

local VALUE = { 100, 320, 330, 500, 900, 0 }

-- Piece-square tables from white's view, indexed by square + 1 (a1 first).
local PST: { { number } } = {
	{ -- pawn
		0, 0, 0, 0, 0, 0, 0, 0,
		5, 10, 10, -20, -20, 10, 10, 5,
		5, -5, -10, 0, 0, -10, -5, 5,
		0, 0, 0, 20, 20, 0, 0, 0,
		5, 5, 10, 25, 25, 10, 5, 5,
		10, 10, 20, 30, 30, 20, 10, 10,
		50, 50, 50, 50, 50, 50, 50, 50,
		0, 0, 0, 0, 0, 0, 0, 0,
	},
	{ -- knight
		-50, -40, -30, -30, -30, -30, -40, -50,
		-40, -20, 0, 5, 5, 0, -20, -40,
		-30, 5, 10, 15, 15, 10, 5, -30,
		-30, 0, 15, 20, 20, 15, 0, -30,
		-30, 5, 15, 20, 20, 15, 5, -30,
		-30, 0, 10, 15, 15, 10, 0, -30,
		-40, -20, 0, 0, 0, 0, -20, -40,
		-50, -40, -30, -30, -30, -30, -40, -50,
	},
	{ -- bishop
		-20, -10, -10, -10, -10, -10, -10, -20,
		-10, 5, 0, 0, 0, 0, 5, -10,
		-10, 10, 10, 10, 10, 10, 10, -10,
		-10, 0, 10, 10, 10, 10, 0, -10,
		-10, 5, 5, 10, 10, 5, 5, -10,
		-10, 0, 5, 10, 10, 5, 0, -10,
		-10, 0, 0, 0, 0, 0, 0, -10,
		-20, -10, -10, -10, -10, -10, -10, -20,
	},
	{ -- rook
		0, 0, 0, 5, 5, 0, 0, 0,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		-5, 0, 0, 0, 0, 0, 0, -5,
		5, 10, 10, 10, 10, 10, 10, 5,
		0, 0, 0, 0, 0, 0, 0, 0,
	},
	{ -- queen
		-20, -10, -10, -5, -5, -10, -10, -20,
		-10, 0, 5, 0, 0, 0, 0, -10,
		-10, 5, 5, 5, 5, 5, 0, -10,
		0, 0, 5, 5, 5, 5, 0, -5,
		-5, 0, 5, 5, 5, 5, 0, -5,
		-10, 0, 5, 5, 5, 5, 0, -10,
		-10, 0, 0, 0, 0, 0, 0, -10,
		-20, -10, -10, -5, -5, -10, -10, -20,
	},
	{ -- king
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

-- Static evaluation in centipawns, from the side to move's view.
function Chess.evaluate(g: Game): number
	local b = g.board
	local score = 0
	for s = 0, 63 do
		local p = b[s]
		if p ~= 0 then
			local k = math.abs(p)
			if p > 0 then
				score += VALUE[k] + PST[k][s + 1]
			else
				-- mirror the square vertically for black
				local ms = (7 - rankOf(s)) * 8 + fileOf(s)
				score -= VALUE[k] + PST[k][ms + 1]
			end
		end
	end
	return score * g.side
end

local MATE = 100000
Chess.MATE = MATE

local function byOrder(a: Move, b: Move): boolean
	return a.order > b.order
end

local function orderMoves(moves: { Move })
	for i = 1, #moves do
		local m = moves[i]
		local v = 0
		if m.captured ~= 0 then
			v = 10 * VALUE[math.abs(m.captured)] + 1000
		end
		if m.promo ~= 0 then
			v += VALUE[m.promo]
		end
		m.order = v
	end
	table.sort(moves, byOrder)
end

local function quiesce(g: Game, alpha: number, beta: number, budget: number): number
	local stand = Chess.evaluate(g)
	if stand >= beta then
		return beta
	end
	if stand > alpha then
		alpha = stand
	end
	if budget <= 0 then
		return alpha
	end
	local side = g.side
	local moves = Chess.pseudoMoves(g, -1)
	local caps: { Move } = {}
	for i = 1, #moves do
		if moves[i].captured ~= 0 then
			table.insert(caps, moves[i])
		end
	end
	orderMoves(caps)
	for i = 1, #caps do
		Chess.makeMove(g, caps[i])
		if not Chess.isAttacked(g, Chess.kingSquare(g, side), -side) then
			local score = -quiesce(g, -beta, -alpha, budget - 1)
			Chess.unmakeMove(g)
			if score >= beta then
				return beta
			end
			if score > alpha then
				alpha = score
			end
		else
			Chess.unmakeMove(g)
		end
	end
	return alpha
end

local function negamax(g: Game, depth: number, alpha: number, beta: number, ply: number): number
	if depth == 0 then
		return quiesce(g, alpha, beta, 4)
	end
	local side = g.side
	local moves = Chess.pseudoMoves(g, -1)
	orderMoves(moves)
	local any = false
	for i = 1, #moves do
		Chess.makeMove(g, moves[i])
		if not Chess.isAttacked(g, Chess.kingSquare(g, side), -side) then
			any = true
			local score = -negamax(g, depth - 1, -beta, -alpha, ply + 1)
			Chess.unmakeMove(g)
			if score >= beta then
				return beta
			end
			if score > alpha then
				alpha = score
			end
		else
			Chess.unmakeMove(g)
		end
	end
	if not any then
		if Chess.inCheck(g) then
			return -MATE + ply
		end
		return 0
	end
	return alpha
end

-- Starts a search for the side to move. depth 1..4; randomness in centipawns
-- adds noise to root scores so the easy levels make human-like mistakes.
function Chess.searchBegin(g: Game, depth: number, randomness: number): Search
	local moves = Chess.legalMoves(g)
	orderMoves(moves)
	return {
		moves = moves,
		index = 1,
		depth = depth,
		randomness = randomness,
		best = nil,
		bestScore = -math.huge,
	}
end

-- Scores root moves until `budget` seconds pass (at least one per call).
-- Returns true once every root move is scored; the answer is search.best.
function Chess.searchStep(g: Game, search: Search, budget: number): boolean
	local start = os.clock()
	while search.index <= #search.moves do
		local m = search.moves[search.index]
		Chess.makeMove(g, m)
		local score = -negamax(g, search.depth - 1, -MATE - 1, MATE + 1, 1)
		Chess.unmakeMove(g)
		if search.randomness > 0 then
			score += math.random(-search.randomness, search.randomness)
		end
		if score > search.bestScore then
			search.bestScore = score
			search.best = m
		end
		search.index += 1
		if os.clock() - start >= budget then
			break
		end
	end
	return search.index > #search.moves
end

-- Blocking search, for tests and tools.
function Chess.bestMove(g: Game, depth: number, randomness: number?): Move?
	local search = Chess.searchBegin(g, depth, randomness or 0)
	while not Chess.searchStep(g, search, math.huge) do
	end
	return search.best
end

return Chess
