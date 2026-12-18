-- Rules and AI tests for ChessEngine. Run headless with `rive . --test`.
-- Perft counts are the standard reference values
-- (chessprogramming.org/Perft_Results): any rules bug changes them.
local Chess = require('ChessEngine')

local function sq(name: string): number
	return Chess.squareFromName(name)
end

local function playAll(g: Chess.Game, moves: { string })
	for _, u in moves do
		assert(Chess.playUci(g, u) ~= nil, 'illegal move in test: ' .. u)
	end
end

local function uciOf(m: Chess.Move?): string
	if m == nil then
		return 'none'
	end
	return Chess.squareName(m.from) .. Chess.squareName(m.to)
end

local function sanOf(rec: Chess.MoveRecord?): string
	return if rec then rec.san else 'illegal'
end

function setup(test: Tester)
	test.group('perft', function()
		test.case('start position to depth 4', function(expect)
			local g = Chess.new()
			expect(Chess.perft(g, 1)).is(20)
			expect(Chess.perft(g, 2)).is(400)
			expect(Chess.perft(g, 3)).is(8902)
			expect(Chess.perft(g, 4)).is(197281)
			expect(Chess.fen(g)).is(Chess.START_FEN)
		end)
		test.case('kiwipete: castling, pins, en passant', function(expect)
			local fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'
			local g = Chess.new(fen)
			expect(Chess.perft(g, 1)).is(48)
			expect(Chess.perft(g, 2)).is(2039)
			expect(Chess.perft(g, 3)).is(97862)
			expect(Chess.fen(g)).is(fen)
		end)
		test.case('position 3: endgame en passant and checks', function(expect)
			local g = Chess.new('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1')
			expect(Chess.perft(g, 1)).is(14)
			expect(Chess.perft(g, 2)).is(191)
			expect(Chess.perft(g, 3)).is(2812)
			expect(Chess.perft(g, 4)).is(43238)
		end)
		test.case('position 4: promotions', function(expect)
			local g = Chess.new('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1')
			expect(Chess.perft(g, 1)).is(6)
			expect(Chess.perft(g, 2)).is(264)
			expect(Chess.perft(g, 3)).is(9467)
		end)
		test.case('position 5', function(expect)
			local g = Chess.new('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8')
			expect(Chess.perft(g, 1)).is(44)
			expect(Chess.perft(g, 2)).is(1486)
			expect(Chess.perft(g, 3)).is(62379)
		end)
	end)

	test.group('rules', function()
		test.case("fool's mate is checkmate for black", function(expect)
			local g = Chess.new()
			playAll(g, { 'f2f3', 'e7e5', 'g2g4' })
			expect(sanOf(Chess.playUci(g, 'd8h4'))).is('Qh4#')
			local status, winner = Chess.status(g)
			expect(status).is('checkmate')
			expect(winner).is(Chess.BLACK)
		end)
		test.case('stalemate', function(expect)
			local status = Chess.status(Chess.new('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'))
			expect(status).is('stalemate')
		end)
		test.case('en passant captures and undoes', function(expect)
			local g = Chess.new()
			playAll(g, { 'e2e4', 'a7a6', 'e4e5', 'd7d5' })
			expect(sanOf(Chess.playUci(g, 'e5d6'))).is('exd6')
			expect(g.board[sq('d5')]).is(0)
			Chess.undo(g)
			expect(g.board[sq('d5')]).is(-Chess.PAWN)
		end)
		test.case('castling both sides moves the rooks', function(expect)
			local g = Chess.new('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')
			expect(sanOf(Chess.playUci(g, 'e1g1'))).is('O-O')
			expect(g.board[sq('f1')]).is(Chess.ROOK)
			expect(sanOf(Chess.playUci(g, 'e8c8'))).is('O-O-O')
			expect(g.board[sq('d8')]).is(-Chess.ROOK)
		end)
		test.case('no castling through an attacked square', function(expect)
			local g = Chess.new('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1')
			expect(uciOf(Chess.findMove(g, sq('e1'), sq('g1')))).is('none')
		end)
		test.case('underpromotion', function(expect)
			local g = Chess.new('8/P6k/8/8/8/8/8/K7 w - - 0 1')
			expect(Chess.isPromotion(g, sq('a7'), sq('a8'))).is(true)
			expect(sanOf(Chess.playUci(g, 'a7a8n'))).is('a8=N')
			expect(g.board[sq('a8')]).is(Chess.KNIGHT)
		end)
		test.case('SAN disambiguates by file', function(expect)
			local g = Chess.new('k7/8/8/8/8/8/8/KN3N2 w - - 0 1')
			expect(sanOf(Chess.playUci(g, 'b1d2'))).is('Nbd2')
		end)
		test.case('draws: material, repetition, fifty moves', function(expect)
			expect((Chess.status(Chess.new('8/8/8/4k3/8/8/8/4K1N1 w - - 0 1')))).is('material')
			local g = Chess.new()
			playAll(g, { 'g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8' })
			expect((Chess.status(g))).is('repetition')
			expect((Chess.status(Chess.new('8/8/8/4k3/8/8/R7/4K3 w - - 100 80')))).is('fifty')
		end)
		test.case('undo returns to the start', function(expect)
			local g = Chess.new()
			playAll(g, { 'e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'e1g1' })
			expect(Chess.moveText(g)).is('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O')
			for _ = 1, 7 do
				Chess.undo(g)
			end
			expect(Chess.fen(g)).is(Chess.START_FEN)
			expect(#g.history).is(0)
		end)
	end)

	test.group('ai', function()
		test.case('finds a back-rank mate', function(expect)
			local g = Chess.new('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1')
			expect(uciOf(Chess.bestMove(g, 3))).is('d1d8')
		end)
		test.case('takes a hanging queen', function(expect)
			local g = Chess.new('4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1')
			expect(uciOf(Chess.bestMove(g, 2))).is('d2d5')
		end)
		test.case('has no move when mated', function(expect)
			local g = Chess.new('rnb1kbnr/pppp1ppp/8/4p3/5PPq/8/PPPPP2P/RNBQKBNR w KQkq - 1 3')
			expect(uciOf(Chess.bestMove(g, 2))).is('none')
		end)
		test.case('a time-sliced search ends where the blocking one does', function(expect)
			local fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
			local g = Chess.new(fen)
			local search = Chess.searchBegin(g, 2, 0)
			local steps = 0
			while not Chess.searchStep(g, search, 0) do
				steps += 1
			end
			expect(steps).greaterThan(1)
			expect(uciOf(search.best)).is(uciOf(Chess.bestMove(g, 2)))
			expect(Chess.fen(g)).is(fen)
		end)
	end)
end

return function(): Tests
	return setup
end
