# Chess (Rive)

A full chess game built as a Rive file, so you can drop it into a native app:
iOS, Android, React Native or Flutter.

- All the rules: castling, en passant, promotion with a piece picker, check,
  checkmate, stalemate, the fifty-move rule, threefold repetition and
  insufficient material.
- Tap a piece and then a square, or drag it. Legal moves are shown, and moves
  slide into place.
- Play the computer (you are White) at Easy, Medium or Hard, or two players
  on one device.
- Undo, a running move list (SAN), captured pieces and the material lead.
- A layout that fits phones and tablets (tested at 390×760, 390×844 and
  768×1024).

Everything runs inside the `.riv` file, written in Luau scripts. Your app
only shows the view. It can also read the game state and send commands
through data binding.

## Project layout

| File | What it is |
| --- | --- |
| `scene.rml` | Artboard, layout, buttons, state machine, view model |
| `ChessEngine.luau` | Rules engine and AI (a module) |
| `Board.luau` | Board view: drawing, input, animation, AI turns |
| `ChessEngine_test.luau` | 18 tests: perft, rules, AI (left out of the `.riv`) |
| `fonts/` | Inter (OFL) and a chess-glyph subset of DejaVu Sans, with licenses |

## Build

You need the [Rive CLI](https://rive.app/cli).

```sh
rive chess-rive              # live preview window, rebuilds on save
rive chess-rive --test       # run the engine tests
rive chess-rive --verify     # compile and type-check
```

Mobile runtimes only run scripted files that Rive has signed. A local build
is not signed, so to make the file you ship, sign in and publish:

```sh
rive login
rive chess-rive --publish    # writes build/chess-rive.riv, signed
```

Publishing uses your Rive account. Check your plan's terms; the free plan
may add a watermark.

## What to load

| | Name |
| --- | --- |
| Artboard | `Chess` (the default) |
| State machine | `Game` (the default) |
| View model | `Chess`, default instance `Game` |
| Fit | **Layout**, so the artboard resizes to your view |

Use the Layout fit. With any other fit, the 390×760 artboard is scaled as a
picture and the board does not resize to the screen.

## The view model

Your app can read these properties. The game updates them after every move.

| Property | Type | Values |
| --- | --- | --- |
| `status` | string | e.g. `Your move`, `Computer is thinking…`, `Check · Black to move`, `Checkmate · White wins`, `Draw · stalemate` |
| `result` | string | `""` while playing, then `1-0`, `0-1` or `1/2-1/2` |
| `gameOver` | boolean | true once the game has ended |
| `moves` | string | the whole game in SAN: `1. e4 e5 2. Nf3 …` |
| `fen` | string | the current position as FEN |
| `mode` | string | `1 Player` or `2 Players` |
| `level` | string | `Easy`, `Medium` or `Hard` |
| `thinking` | boolean | true while the computer is searching |

Your app can also write these:

| Property | Type | Effect |
| --- | --- | --- |
| `newGame` | trigger | start again from the start position |
| `undo` | trigger | take back a move (against the computer, your move and its reply) |
| `toggleMode` | trigger | switch between vs computer and two players |
| `toggleLevel` | trigger | cycle Easy → Medium → Hard |
| `startFen` | string | set a FEN to start from that position (empty = normal start) |

The on-screen buttons fire the same triggers, so you can hide them in your own
UI or leave them as they are. The other properties (`caption`,
`recentMoves`, `whiteName`, `blackCaptured`, `statusColor`, and so on) only
drive the on-screen labels.

## Embedding

Add `chess-rive.riv` to your app's resources, then follow your platform. These
snippets follow Rive's runtime docs (rive.app/docs, Runtimes → Data Binding
and Layouts). Check them against the runtime version you install.

### iOS (SwiftUI, RiveRuntime)

```swift
import RiveRuntime

struct ChessView: View {
    @StateObject private var rive = RiveViewModel(fileName: "chess-rive")
    @State private var game: RiveDataBindingViewModel.Instance?

    var body: some View {
        rive.view()
            .onAppear {
                rive.fit = .layout
                rive.layoutScaleFactor = RiveViewModel.layoutScaleFactorAutomatic
                rive.riveModel?.enableAutoBind { instance in
                    game = instance
                    _ = instance.stringProperty(fromPath: "result")?.addListener { result in
                        if !result.isEmpty { print("Game over: \(result)") }
                    }
                }
            }
    }

    func newGame() { game?.triggerProperty(fromPath: "newGame")?.trigger() }
    func load(fen: String) { game?.stringProperty(fromPath: "startFen")?.value = fen }
}
```

### Android (Jetpack Compose, rive-android)

```kotlin
val worker = rememberRiveWorker()
val fileResult = rememberRiveFile(RiveFileSource.RawRes.from(R.raw.chess_rive), worker)
val vmiResult = fileResult.andThen { file -> rememberViewModelInstanceResult(file) }

when (val content = fileResult.zip(vmiResult)) {
    is Result.Success -> {
        val (file, game) = content.value
        val status by game.getStringFlow("status").collectAsStateWithLifecycle("")
        val result by game.getStringFlow("result").collectAsStateWithLifecycle("")

        Rive(file = file, viewModelInstance = game, fit = Fit.Layout())

        // Commands from your own UI:
        // game.fireTrigger("newGame")
        // game.fireTrigger("undo")
        // game.setString("startFen", "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3")
    }
    else -> { /* loading or error */ }
}
```

Android resource names can't contain hyphens. Rename the file to
`res/raw/chess_rive.riv`.

### React Native (@rive-app/react-native)

```tsx
import { RiveView, useRiveFile, useViewModelInstance,
         useRiveString, useRiveTrigger, Fit } from '@rive-app/react-native';

export function Chess() {
  const { riveFile } = useRiveFile(require('./chess-rive.riv'));
  const { instance } = useViewModelInstance(riveFile, { async: true });

  const { value: result } = useRiveString('result', instance);
  const { setValue: setStartFen } = useRiveString('startFen', instance);
  const { trigger: newGame } = useRiveTrigger('newGame', instance);

  return riveFile && instance && (
    <RiveView file={riveFile} dataBind={instance} fit={Fit.Layout} style={{ flex: 1 }} />
  );
}
```

### Flutter (rive)

```dart
final file = await File.asset('assets/chess-rive.riv', riveFactory: Factory.rive);
final controller = RiveWidgetController(file!);
final game = controller.dataBind(DataBind.auto());

final result = game.string('result')!;
result.addListener((value) { if (value.isNotEmpty) print('Game over: $value'); });

// Commands:
game.trigger('newGame')!.trigger();
game.string('startFen')!.value = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';

// In build():
RiveWidget(controller: controller, fit: Fit.layout);
```

Dispose `game`, `controller` and `file` when the screen goes away.

## Notes

- The computer searches a little each frame (time-sliced), so the UI never
  freezes. On Hard, older phones may drop a few frames while it thinks.
- All art (board, pieces, highlights) is drawn by the scripts. The pieces
  come from the chess glyphs in DejaVu Sans; there are no image assets.
