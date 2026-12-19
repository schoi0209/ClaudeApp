-- Board: the chess playfield. Draws the board and pieces, takes taps and
-- drags, runs the computer opponent a slice at a time, and publishes the game
-- state to the view model that the surrounding markup (status, move list,
-- buttons) is bound to. The buttons reach back here through view model
-- triggers: newGame, undo, toggleMode, toggleLevel.
local Chess = require('ChessEngine')

type Anim = {
	piece: number,
	from: number,
	to: number,
	t: number,
}

type Glyphs = {
	body: { Path },
	lines: { Path },
}

type Board = {
	context: Context?,
	game: Chess.Game,
	glyphs: Glyphs?,
	labelFont: Font?,
	labels: { Text },
	labelSize: number,

	-- geometry, from resize
	size: Vector,
	origin: Vector,
	sq: number,
	darkSquares: Path,
	frame: Path,

	-- interaction
	selected: number,
	targets: { [number]: boolean },
	dragging: boolean,
	dragPos: Vector,
	downSquare: number,
	wasSelected: boolean,
	promoFrom: number,
	promoTo: number,
	anim: Anim?,

	-- computer opponent
	vsComputer: boolean,
	level: number,
	computerSide: number,
	search: Chess.Search?,
	thinkDelay: number,

	status: string,
	result: string,

	-- view model handles, nil until the view model is bound
	statusText: Property<string>?,
	movesText: Property<string>?,
	recentText: Property<string>?,
	captionText: Property<string>?,
	modeText: Property<string>?,
	levelText: Property<string>?,
	resultText: Property<string>?,
	fenText: Property<string>?,
	thinking: Property<boolean>?,
	gameOver: Property<boolean>?,
	startFen: Property<string>?,
	blackName: Property<string>?,
	blackCaptured: Property<string>?,
	blackLead: Property<string>?,
	whiteName: Property<string>?,
	whiteCaptured: Property<string>?,
	whiteLead: Property<string>?,
	statusColor: Property<Color>?,

	paints: { [string]: Paint },
}

local ANIM_SECONDS = 0.16
local LEVEL_NAMES = { 'Easy', 'Medium', 'Hard' }
local LEVEL_DEPTH = { 1, 2, 3 }
local LEVEL_NOISE = { 140, 25, 0 }
local FILES = 'abcdefgh'

-- Glyph geometry of the DejaVu chess symbols, in ems: the drawing spans
-- 0.73 em above the baseline and sits centred on a 0.896 em advance.
local GLYPH_CENTER_X = 0.448
local GLYPH_CENTER_Y = -0.3652
local GLYPH_SCALE = 1.04 -- font size as a fraction of a square

local function paint(self: Board, name: string): Paint
	return self.paints[name]
end

local function rect(path: Path, x: number, y: number, w: number, h: number)
	path:moveTo(Vector.xy(x, y))
	path:lineTo(Vector.xy(x + w, y))
	path:lineTo(Vector.xy(x + w, y + h))
	path:lineTo(Vector.xy(x, y + h))
	path:close()
end

local function roundRect(path: Path, x: number, y: number, w: number, h: number, r: number)
	local k = r * 0.4477 -- 1 - kappa, for quarter circles from cubics
	path:moveTo(Vector.xy(x + r, y))
	path:lineTo(Vector.xy(x + w - r, y))
	path:cubicTo(Vector.xy(x + w - k, y), Vector.xy(x + w, y + k), Vector.xy(x + w, y + r))
	path:lineTo(Vector.xy(x + w, y + h - r))
	path:cubicTo(Vector.xy(x + w, y + h - k), Vector.xy(x + w - k, y + h), Vector.xy(x + w - r, y + h))
	path:lineTo(Vector.xy(x + r, y + h))
	path:cubicTo(Vector.xy(x + k, y + h), Vector.xy(x, y + h - k), Vector.xy(x, y + h - r))
	path:lineTo(Vector.xy(x, y + r))
	path:cubicTo(Vector.xy(x, y + k), Vector.xy(x + k, y), Vector.xy(x + r, y))
	path:close()
end

local function circle(path: Path, cx: number, cy: number, r: number)
	local k = r * 0.5523
	path:moveTo(Vector.xy(cx + r, cy))
	path:cubicTo(Vector.xy(cx + r, cy + k), Vector.xy(cx + k, cy + r), Vector.xy(cx, cy + r))
	path:cubicTo(Vector.xy(cx - k, cy + r), Vector.xy(cx - r, cy + k), Vector.xy(cx - r, cy))
	path:cubicTo(Vector.xy(cx - r, cy - k), Vector.xy(cx - k, cy - r), Vector.xy(cx, cy - r))
	path:cubicTo(Vector.xy(cx + k, cy - r), Vector.xy(cx + r, cy - k), Vector.xy(cx + r, cy))
	path:close()
end

-- A ring: the outer circle clockwise, the inner one the other way round, so
-- the clockwise fill rule leaves a hole.
local function ring(path: Path, cx: number, cy: number, r: number, inner: number)
	circle(path, cx, cy, r)
	local k = inner * 0.5523
	path:moveTo(Vector.xy(cx + inner, cy))
	path:cubicTo(Vector.xy(cx + inner, cy - k), Vector.xy(cx + k, cy - inner), Vector.xy(cx, cy - inner))
	path:cubicTo(Vector.xy(cx - k, cy - inner), Vector.xy(cx - inner, cy - k), Vector.xy(cx - inner, cy))
	path:cubicTo(Vector.xy(cx - inner, cy + k), Vector.xy(cx - k, cy + inner), Vector.xy(cx, cy + inner))
	path:cubicTo(Vector.xy(cx + k, cy + inner), Vector.xy(cx + inner, cy + k), Vector.xy(cx + inner, cy))
	path:close()
end

-- Top-left corner of a square in local coordinates. White plays up the screen.
local function squareXY(self: Board, s: number): Vector
	local f = Chess.fileOf(s)
	local r = Chess.rankOf(s)
	return Vector.xy(self.origin.x + f * self.sq, self.origin.y + (7 - r) * self.sq)
end

local function squareCenter(self: Board, s: number): Vector
	local p = squareXY(self, s)
	return Vector.xy(p.x + self.sq / 2, p.y + self.sq / 2)
end

local function squareAt(self: Board, p: Vector): number
	if self.sq <= 0 then
		return -1
	end
	local f = math.floor((p.x - self.origin.x) / self.sq)
	local r = 7 - math.floor((p.y - self.origin.y) / self.sq)
	if f < 0 or f > 7 or r < 0 or r > 7 then
		return -1
	end
	return r * 8 + f
end

-- ---------------------------------------------------------------------------
-- Game flow
-- ---------------------------------------------------------------------------

local function humanToMove(self: Board): boolean
	return not self.vsComputer or self.game.side ~= self.computerSide
end

-- The tail of the move list, cut at a move number: '… 12. Nf3 Nc6 13. O-O'.
local function recentMoves(moves: string): string
	local limit = 46
	if #moves <= limit then
		return moves
	end
	local cut = #moves - limit
	local at = string.find(moves, '%d+%.', cut)
	if at == nil then
		return '… ' .. string.sub(moves, cut)
	end
	return '… ' .. string.sub(moves, at)
end

-- Pieces each side has taken, as solid chess glyphs, plus the material lead.
local START_COUNT = { 8, 2, 2, 2, 1 }
local POINTS = { 1, 3, 3, 5, 9 }
local SOLID_GLYPH = { '♟', '♞', '♝', '♜', '♛' }
local SHOW_ORDER = { 5, 4, 3, 2, 1 }

local function captured(board: { [number]: number }, side: number): (string, number)
	-- the pieces of `side` that are no longer on the board
	local count = { 0, 0, 0, 0, 0 }
	local material = 0
	for s = 0, 63 do
		local p = board[s] * side
		if p > 0 and p < 6 then
			count[p] += 1
			material += POINTS[p]
		end
	end
	local parts: { string } = {}
	for _, kind in SHOW_ORDER do
		for _ = 1, math.max(0, START_COUNT[kind] - count[kind]) do
			table.insert(parts, SOLID_GLYPH[kind])
		end
	end
	return table.concat(parts, ''), material
end

local function publishPlayers(self: Board)
	local g = self.game
	local takenFromBlack, blackMaterial = captured(g.board, Chess.BLACK)
	local takenFromWhite, whiteMaterial = captured(g.board, Chess.WHITE)
	local lead = whiteMaterial - blackMaterial
	if self.whiteName then
		self.whiteName.value = if self.vsComputer then 'You' else 'White'
	end
	if self.blackName then
		self.blackName.value = if self.vsComputer then 'Computer' else 'Black'
	end
	if self.whiteCaptured then
		self.whiteCaptured.value = takenFromBlack
	end
	if self.blackCaptured then
		self.blackCaptured.value = takenFromWhite
	end
	if self.whiteLead then
		self.whiteLead.value = if lead > 0 then '  +' .. tostring(lead) else ''
	end
	if self.blackLead then
		self.blackLead.value = if lead < 0 then '  +' .. tostring(-lead) else ''
	end
end

local STATUS_NORMAL = Color.rgb(34, 38, 46)
local STATUS_CHECK = Color.rgb(120, 70, 30)
local STATUS_WON = Color.rgb(63, 107, 58)
local STATUS_LOST = Color.rgb(122, 44, 44)

local function publish(self: Board)
	local g = self.game
	local status, winner = Chess.status(g)
	local sideName = if g.side == Chess.WHITE then 'White' else 'Black'
	local text: string
	local result = ''
	if status == 'checkmate' then
		local who = if winner == Chess.WHITE then 'White' else 'Black'
		text = 'Checkmate · ' .. who .. ' wins'
		result = if winner == Chess.WHITE then '1-0' else '0-1'
	elseif status == 'stalemate' then
		text = 'Draw · stalemate'
	elseif status == 'fifty' then
		text = 'Draw · fifty-move rule'
	elseif status == 'repetition' then
		text = 'Draw · threefold repetition'
	elseif status == 'material' then
		text = 'Draw · insufficient material'
	elseif self.vsComputer and g.side == self.computerSide then
		text = if Chess.inCheck(g) then 'Check · computer is thinking' else 'Computer is thinking…'
	elseif Chess.inCheck(g) then
		text = 'Check · ' .. sideName .. ' to move'
	else
		text = if self.vsComputer then 'Your move' else sideName .. ' to move'
	end
	if status ~= 'playing' and result == '' then
		result = '1/2-1/2'
	end
	self.status = status
	self.result = result

	if self.statusText then
		self.statusText.value = text
	end
	local moves = Chess.moveText(g)
	if self.movesText then
		self.movesText.value = moves
	end
	if self.recentText then
		self.recentText.value = if moves == '' then 'No moves yet' else recentMoves(moves)
	end
	if self.captionText then
		self.captionText.value = if self.vsComputer
			then 'vs Computer · ' .. LEVEL_NAMES[self.level]
			else 'Two players'
	end
	if self.modeText then
		self.modeText.value = if self.vsComputer then '1 Player' else '2 Players'
	end
	if self.levelText then
		self.levelText.value = LEVEL_NAMES[self.level]
	end
	if self.resultText then
		self.resultText.value = result
	end
	if self.fenText then
		self.fenText.value = Chess.fen(g)
	end
	if self.thinking then
		self.thinking.value = self.search ~= nil
			or (self.vsComputer and status == 'playing' and g.side == self.computerSide)
	end
	if self.gameOver then
		self.gameOver.value = status ~= 'playing'
	end
	if self.statusColor then
		local color = STATUS_NORMAL
		if status == 'checkmate' and self.vsComputer and winner == self.computerSide then
			color = STATUS_LOST
		elseif status ~= 'playing' then
			color = STATUS_WON
		elseif Chess.inCheck(g) then
			color = STATUS_CHECK
		end
		self.statusColor.value = color
	end
	publishPlayers(self)
end

local function clearSelection(self: Board)
	self.selected = -1
	self.targets = {}
	self.dragging = false
	self.promoFrom = -1
	self.promoTo = -1
end

local function select(self: Board, s: number)
	self.selected = s
	self.targets = {}
	for _, t in Chess.targetsFrom(self.game, s) do
		self.targets[t] = true
	end
end

local function wake(self: Board)
	local context = self.context
	if context then
		context:markNeedsUpdate()
	end
end

local function playMove(self: Board, m: Chess.Move, animate: boolean)
	local piece = self.game.board[m.from]
	Chess.playMove(self.game, m)
	if animate then
		self.anim = {
			piece = if m.promo ~= 0 then m.promo * (if piece > 0 then 1 else -1) else piece,
			from = m.from,
			to = m.to,
			t = 0,
		}
	else
		self.anim = nil
	end
	self.thinkDelay = 0.35
	clearSelection(self)
	publish(self)
end

local function tryHumanMove(self: Board, from: number, to: number, animate: boolean): boolean
	if Chess.isPromotion(self.game, from, to) then
		self.promoFrom = from
		self.promoTo = to
		self.dragging = false
		return true
	end
	local m = Chess.findMove(self.game, from, to)
	if m == nil then
		return false
	end
	playMove(self, m, animate)
	return true
end

-- startFen (from the host app, or --data) sets up a position; empty means
-- the normal starting position.
local function startPosition(self: Board): string
	local start = self.startFen
	if start and start.value ~= '' then
		return start.value
	end
	return Chess.START_FEN
end

local function newGame(self: Board)
	self.game = Chess.new(startPosition(self))
	self.search = nil
	self.anim = nil
	clearSelection(self)
	publish(self)
	wake(self)
end

local function undo(self: Board)
	self.search = nil
	self.anim = nil
	clearSelection(self)
	Chess.undo(self.game)
	-- against the computer, step back to the player's own turn
	if self.vsComputer and self.game.side == self.computerSide and #self.game.history > 0 then
		Chess.undo(self.game)
	end
	self.thinkDelay = 0.6
	publish(self)
	wake(self)
end

local function toggleMode(self: Board)
	self.vsComputer = not self.vsComputer
	self.search = nil
	self.thinkDelay = 0.5
	clearSelection(self)
	publish(self)
	wake(self)
end

local function toggleLevel(self: Board)
	self.level = self.level % #LEVEL_NAMES + 1
	self.search = nil
	publish(self)
	wake(self)
end

-- ---------------------------------------------------------------------------
-- Lifecycle
-- ---------------------------------------------------------------------------

local function glyphPath(font: Font, codepoint: number): Path
	local text = Text.new()
	text:append(utf8.char(codepoint), { font = font, size = 1 })
	local glyph = text:line(1):glyph(1)
	return font:glyphPath(glyph.id)
end

local function onTrigger(vm: ViewModel, name: string, fn: () -> ())
	local trigger = vm:getTrigger(name)
	if trigger then
		trigger:addListener(fn)
	end
end

function init(self: Board, context: Context): boolean
	self.context = context

	local pieceFont = context:font('ChessPieces')
	if pieceFont then
		local body: { Path } = {}
		local lines: { Path } = {}
		for kind = 1, 6 do
			-- U+265F..265A are the solid pawn..king; U+2659..2654 the outlined.
			body[kind] = glyphPath(pieceFont, 0x2660 - kind)
			lines[kind] = glyphPath(pieceFont, 0x265A - kind)
		end
		self.glyphs = { body = body, lines = lines }
	end
	self.labelFont = context:font('Inter-SemiBold')

	local vm = context:viewModel()
	if vm == nil then
		-- The first instance runs before the view model is bound and is
		-- thrown away; the next one does the wiring.
		return true
	end
	self.statusText = vm:getString('status')
	self.movesText = vm:getString('moves')
	self.recentText = vm:getString('recentMoves')
	self.captionText = vm:getString('caption')
	self.modeText = vm:getString('mode')
	self.levelText = vm:getString('level')
	self.resultText = vm:getString('result')
	self.fenText = vm:getString('fen')
	self.thinking = vm:getBoolean('thinking')
	self.gameOver = vm:getBoolean('gameOver')
	self.startFen = vm:getString('startFen')
	self.blackName = vm:getString('blackName')
	self.blackCaptured = vm:getString('blackCaptured')
	self.blackLead = vm:getString('blackLead')
	self.whiteName = vm:getString('whiteName')
	self.whiteCaptured = vm:getString('whiteCaptured')
	self.whiteLead = vm:getString('whiteLead')
	self.statusColor = vm:getColor('statusColor')
	local startFen = self.startFen
	if startFen then
		self.game = Chess.new(startPosition(self))
		startFen:addListener(function()
			newGame(self)
		end)
	end

	onTrigger(vm, 'newGame', function()
		newGame(self)
	end)
	onTrigger(vm, 'undo', function()
		undo(self)
	end)
	onTrigger(vm, 'toggleMode', function()
		toggleMode(self)
	end)
	onTrigger(vm, 'toggleLevel', function()
		toggleLevel(self)
	end)
	publish(self)
	return true
end

local function buildLabels(self: Board)
	self.labels = {}
	local font = self.labelFont
	if font == nil or self.sq <= 0 then
		return
	end
	self.labelSize = math.max(8, self.sq * 0.17)
	for i = 1, 16 do
		local text = Text.new()
		local label = if i <= 8 then string.sub(FILES, i, i) else tostring(i - 8)
		text:append(label, { font = font, size = self.labelSize })
		self.labels[i] = text
	end
end

function resize(self: Board, size: Vector, scale: number)
	self.size = size
	local side = math.min(size.x, size.y)
	self.sq = math.floor(side / 8)
	local boardSize = self.sq * 8
	self.origin = Vector.xy(math.floor((size.x - boardSize) / 2), math.floor((size.y - boardSize) / 2))

	local dark = Path.new()
	for s = 0, 63 do
		if (Chess.fileOf(s) + Chess.rankOf(s)) % 2 == 0 then
			local p = squareXY(self, s)
			rect(dark, p.x, p.y, self.sq, self.sq)
		end
	end
	self.darkSquares = dark

	local frame = Path.new()
	local pad = math.max(4, self.sq * 0.08)
	roundRect(frame, self.origin.x - pad, self.origin.y - pad, boardSize + pad * 2, boardSize + pad * 2, pad * 1.6)
	self.frame = frame
	buildLabels(self)
end

function advance(self: Board, seconds: number): boolean
	local busy = false
	local anim = self.anim
	if anim then
		anim.t += seconds / ANIM_SECONDS
		if anim.t >= 1 then
			self.anim = nil
		end
		busy = true
	end

	if self.vsComputer and self.status == 'playing' and self.game.side == self.computerSide then
		if self.thinkDelay > 0 then
			self.thinkDelay -= seconds
		elseif self.anim == nil then
			local search: Chess.Search = self.search
				or Chess.searchBegin(self.game, LEVEL_DEPTH[self.level], LEVEL_NOISE[self.level])
			self.search = search
			-- a few milliseconds a frame keeps the board responsive
			if Chess.searchStep(self.game, search, 0.006) then
				self.search = nil
				local best = search.best
				if best then
					playMove(self, best, true)
				end
			end
		end
		busy = true
	end
	return busy or self.dragging
end

-- ---------------------------------------------------------------------------
-- Drawing
-- ---------------------------------------------------------------------------

local function pieceTransform(self: Board, center: Vector, scale: number): Mat2D
	local size = self.sq * GLYPH_SCALE * scale
	return Mat2D.withScaleAndTranslation(
		size,
		size,
		center.x - GLYPH_CENTER_X * size,
		center.y - GLYPH_CENTER_Y * size
	)
end

local function renderPiece(self: Board, renderer: Renderer, piece: number, center: Vector, scale: number)
	local glyphs = self.glyphs
	if glyphs == nil or piece == 0 then
		return
	end
	local kind = math.abs(piece)
	renderer:save()
	renderer:transform(pieceTransform(self, center, scale))
	if piece > 0 then
		renderer:drawPath(glyphs.body[kind], paint(self, 'whiteBody'))
		renderer:drawPath(glyphs.lines[kind], paint(self, 'whiteLines'))
	else
		renderer:drawPath(glyphs.body[kind], paint(self, 'blackBody'))
		renderer:drawPath(glyphs.lines[kind], paint(self, 'blackLines'))
	end
	renderer:restore()
end

local function fillSquare(self: Board, renderer: Renderer, s: number, p: Paint)
	local path = Path.new()
	local xy = squareXY(self, s)
	rect(path, xy.x, xy.y, self.sq, self.sq)
	renderer:drawPath(path, p)
end

local function drawLabels(self: Board, renderer: Renderer)
	if #self.labels < 16 then
		return
	end
	local inset = self.sq * 0.06
	for f = 0, 7 do
		-- file letters along the bottom edge, bottom-right of each square
		local s = f
		local xy = squareXY(self, s)
		local text = self.labels[f + 1]
		local lo, hi = text:bounds()
		local onDark = (f % 2) == 0
		renderer:save()
		renderer:transform(
			Mat2D.withTranslation(xy.x + self.sq - inset - (hi.x - lo.x), xy.y + self.sq - inset - (hi.y - lo.y))
		)
		text:draw(renderer, paint(self, if onDark then 'labelOnDark' else 'labelOnLight'))
		renderer:restore()
	end
	for r = 0, 7 do
		-- rank numbers down the left edge, top-left of each square
		local s = r * 8
		local xy = squareXY(self, s)
		local text = self.labels[9 + r]
		local onDark = (r % 2) == 0
		renderer:save()
		renderer:transform(Mat2D.withTranslation(xy.x + inset, xy.y + inset * 0.6))
		text:draw(renderer, paint(self, if onDark then 'labelOnDark' else 'labelOnLight'))
		renderer:restore()
	end
end

local function drawPromotionPicker(self: Board, renderer: Renderer)
	if self.promoTo < 0 then
		return
	end
	local veil = Path.new()
	rect(veil, self.origin.x, self.origin.y, self.sq * 8, self.sq * 8)
	renderer:drawPath(veil, paint(self, 'veil'))
	local side = self.game.side
	local f = Chess.fileOf(self.promoTo)
	local choices = { Chess.QUEEN, Chess.ROOK, Chess.BISHOP, Chess.KNIGHT }
	for i, kind in choices do
		-- white picks downward from the 8th rank, black upward from the 1st
		local rank = if side == Chess.WHITE then 8 - i else i - 1
		local s = rank * 8 + f
		local c = squareCenter(self, s)
		local disc = Path.new()
		circle(disc, c.x, c.y, self.sq * 0.47)
		renderer:drawPath(disc, paint(self, 'pickerDisc'))
		renderPiece(self, renderer, kind * side, c, 0.92)
	end
end

function draw(self: Board, renderer: Renderer)
	if self.sq <= 0 then
		return
	end
	local g = self.game
	renderer:drawPath(self.frame, paint(self, 'frame'))
	local light = Path.new()
	rect(light, self.origin.x, self.origin.y, self.sq * 8, self.sq * 8)
	renderer:drawPath(light, paint(self, 'light'))
	renderer:drawPath(self.darkSquares, paint(self, 'dark'))

	local last = Chess.lastMove(g)
	if last then
		fillSquare(self, renderer, last.from, paint(self, 'lastMove'))
		fillSquare(self, renderer, last.to, paint(self, 'lastMove'))
	end
	if self.selected >= 0 then
		fillSquare(self, renderer, self.selected, paint(self, 'selected'))
	end
	drawLabels(self, renderer)

	if Chess.inCheck(g) then
		local king = Chess.kingSquare(g, g.side)
		fillSquare(self, renderer, king, paint(self, 'checkSquare'))
		local c = squareCenter(self, king)
		local glow = Path.new()
		circle(glow, c.x, c.y, self.sq * 0.34)
		local p = paint(self, 'check')
		p.feather = self.sq * 0.3
		renderer:drawPath(glow, p)
	end

	-- pieces, leaving out the one being dragged or still sliding
	local anim = self.anim
	for s = 0, 63 do
		local p = g.board[s]
		local hidden = (self.dragging and s == self.selected) or (anim ~= nil and s == anim.to)
		if p ~= 0 and not hidden then
			renderPiece(self, renderer, p, squareCenter(self, s), 1)
		end
	end

	-- move hints: a dot on an empty square, a ring around a capture
	for t, _ in self.targets do
		local c = squareCenter(self, t)
		local hint = Path.new()
		if g.board[t] ~= 0 or (t == g.ep and math.abs(g.board[self.selected]) == Chess.PAWN) then
			ring(hint, c.x, c.y, self.sq * 0.48, self.sq * 0.39)
		else
			circle(hint, c.x, c.y, self.sq * 0.15)
		end
		renderer:drawPath(hint, paint(self, 'hint'))
	end

	if anim then
		local t = math.min(1, anim.t)
		local e = 1 - (1 - t) * (1 - t) * (1 - t) -- ease out cubic
		local a = squareCenter(self, anim.from)
		local b = squareCenter(self, anim.to)
		renderPiece(self, renderer, anim.piece, Vector.lerp(a, b, e), 1)
	end
	if self.dragging and self.selected >= 0 then
		renderPiece(self, renderer, g.board[self.selected], self.dragPos, 1.15)
	end
	drawPromotionPicker(self, renderer)
end

-- ---------------------------------------------------------------------------
-- Input: tap a piece then a square, or drag it there
-- ---------------------------------------------------------------------------

local function insideBoard(self: Board, p: Vector): boolean
	return squareAt(self, p) >= 0
end

function pointerDown(self: Board, event: PointerEvent)
	if not insideBoard(self, event.position) then
		return
	end
	event:hit()
	local g = self.game
	local s = squareAt(self, event.position)

	if self.promoTo >= 0 then
		local f = Chess.fileOf(self.promoTo)
		local choices = { Chess.QUEEN, Chess.ROOK, Chess.BISHOP, Chess.KNIGHT }
		for i, kind in choices do
			local rank = if g.side == Chess.WHITE then 8 - i else i - 1
			if s == rank * 8 + f then
				local m = Chess.findMove(g, self.promoFrom, self.promoTo, kind)
				if m then
					playMove(self, m, false)
				end
				return
			end
		end
		clearSelection(self)
		return
	end

	if self.status ~= 'playing' or not humanToMove(self) or self.anim ~= nil then
		return
	end
	self.downSquare = s
	local p = g.board[s]
	if self.selected >= 0 and self.targets[s] then
		tryHumanMove(self, self.selected, s, true)
		return
	end
	if p ~= 0 and (p > 0) == (g.side == Chess.WHITE) then
		self.wasSelected = self.selected == s
		select(self, s)
		self.dragging = true
		self.dragPos = event.position
		wake(self)
	else
		clearSelection(self)
	end
end

function pointerMove(self: Board, event: PointerEvent)
	if self.dragging then
		self.dragPos = event.position
		event:hit()
		wake(self)
	end
end

function pointerUp(self: Board, event: PointerEvent)
	if not self.dragging then
		return
	end
	event:hit()
	self.dragging = false
	local s = squareAt(self, event.position)
	if s >= 0 and s ~= self.selected and self.targets[s] then
		-- dropped on a legal square: no slide, the piece is already there
		tryHumanMove(self, self.selected, s, false)
	elseif s == self.downSquare and self.wasSelected then
		-- a second tap on the selected piece puts it down
		clearSelection(self)
	end
	wake(self)
end

function pointerExit(self: Board, event: PointerEvent)
	if self.dragging then
		self.dragging = false
		wake(self)
	end
end

return function(context: Context): Layout<Board>
	local paints: { [string]: Paint } = {
		frame = Paint.with({ color = Color.rgb(58, 46, 36) }),
		light = Paint.with({ color = Color.rgb(240, 228, 204) }),
		dark = Paint.with({ color = Color.rgb(116, 150, 104) }),
		lastMove = Paint.with({ color = Color.rgba(246, 214, 72, 110) }),
		selected = Paint.with({ color = Color.rgba(246, 214, 72, 170) }),
		check = Paint.with({ color = Color.rgba(255, 40, 30, 230) }),
		checkSquare = Paint.with({ color = Color.rgba(220, 60, 50, 90) }),
		hint = Paint.with({ color = Color.rgba(20, 30, 20, 70) }),
		whiteBody = Paint.with({ color = Color.rgb(252, 250, 244) }),
		whiteLines = Paint.with({ color = Color.rgb(34, 30, 28) }),
		blackBody = Paint.with({ color = Color.rgb(38, 36, 40) }),
		blackLines = Paint.with({ color = Color.rgb(16, 15, 18) }),
		labelOnDark = Paint.with({ color = Color.rgb(240, 228, 204) }),
		labelOnLight = Paint.with({ color = Color.rgb(116, 150, 104) }),
		veil = Paint.with({ color = Color.rgba(18, 20, 24, 150) }),
		pickerDisc = Paint.with({ color = Color.rgb(240, 228, 204) }),
	}
	return {
		context = nil,
		game = Chess.new(),
		glyphs = nil,
		labelFont = nil,
		labels = {},
		labelSize = 10,
		size = Vector.xy(0, 0),
		origin = Vector.xy(0, 0),
		sq = 0,
		darkSquares = Path.new(),
		frame = Path.new(),
		selected = -1,
		targets = {},
		dragging = false,
		dragPos = Vector.xy(0, 0),
		downSquare = -1,
		wasSelected = false,
		promoFrom = -1,
		promoTo = -1,
		anim = nil,
		vsComputer = true,
		level = 2,
		computerSide = Chess.BLACK,
		search = nil,
		thinkDelay = 0,
		status = 'playing',
		result = '',
		statusText = nil,
		movesText = nil,
		recentText = nil,
		captionText = nil,
		modeText = nil,
		levelText = nil,
		resultText = nil,
		fenText = nil,
		thinking = nil,
		gameOver = nil,
		startFen = nil,
		blackName = nil,
		blackCaptured = nil,
		blackLead = nil,
		whiteName = nil,
		whiteCaptured = nil,
		whiteLead = nil,
		statusColor = nil,
		paints = paints,
		init = init,
		resize = resize,
		advance = advance,
		draw = draw,
		pointerDown = pointerDown,
		pointerMove = pointerMove,
		pointerUp = pointerUp,
		pointerExit = pointerExit,
	}
end
