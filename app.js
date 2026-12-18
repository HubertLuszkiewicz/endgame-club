import { Chess } from "chess.js";
import { YOUTUBE_VIDEO_IDS } from "./youtube-videos.js";

const STORAGE_KEY = "endgame-club-progress-v1";
const PIECES = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};
const FILES = "abcdefgh";
const els = Object.fromEntries(
  [
    "chessboard",
    "feedback",
    "turnDot",
    "turnLabel",
    "orientationLabel",
    "puzzleNumber",
    "puzzleRating",
    "userRating",
    "currentStreak",
    "bestStreak",
    "solvedCount",
    "accuracyBar",
    "accuracyValue",
    "ratingMin",
    "ratingMax",
    "rangeLabel",
    "themeSelect",
    "boardTheme",
    "soundToggle",
    "themeToggle",
    "musicPlayer",
    "musicStatus",
    "flipButton",
    "drawModeButton",
    "clearDrawingsButton",
    "hintButton",
    "solutionButton",
    "skipButton",
    "nextButton",
    "resetButton",
    "promotionDialog",
    "promotionOptions",
    "toast",
  ].map((key) => [
    key,
    document.getElementById(
      key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
    ),
  ]),
);

let puzzles = [];
let game;
let currentPuzzle;
let solutionIndex = 0;
let orientation = "w";
let selectedSquare = null;
let legalMoves = [];
let lastMove = null;
let hintLevel = 0;
let hintSquares = [];
let puzzleLocked = false;
let isRevealing = false;
let sessionNumber = 0;
let soundEnabled = true;
let backgroundMusicStarted = false;
let toastTimer;
let puzzleEpoch = 0;
let stats = loadStats();
let audioContext;
const DRAWING_COLORS = {
  green: "#19a646",
  red: "#e13e45",
  blue: "#2878e8",
};
let drawings = [];
let drawMode = false;
let drawingGesture = null;
let suppressTouchClick = false;

function loadStats() {
  const defaults = {
    rating: 1200,
    streak: 0,
    bestStreak: 0,
    solved: 0,
    correctAttempts: 0,
    totalAttempts: 0,
    sound: true,
    dark: document.documentElement.classList.contains("dark"),
    boardTheme: "classic",
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

function saveStats() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    showToast("Progress could not be saved in this browser.");
  }
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("visible"), 2600);
}

function setFeedback(message, kind = "") {
  els.feedback.textContent = message;
  els.feedback.className = `feedback${kind ? ` ${kind}` : ""}`;
}

function renderStats() {
  els.userRating.textContent = stats.rating;
  els.currentStreak.textContent = stats.streak;
  els.bestStreak.textContent = stats.bestStreak;
  els.solvedCount.textContent = stats.solved;
  const accuracy = stats.totalAttempts
    ? Math.round((stats.correctAttempts / stats.totalAttempts) * 100)
    : null;
  els.accuracyValue.textContent = accuracy === null ? "—" : `${accuracy}%`;
  els.accuracyBar.style.width = `${accuracy ?? 0}%`;
}

function allThemes() {
  return [...new Set(puzzles.flatMap((puzzle) => puzzle.themes))].sort((a, b) =>
    a.localeCompare(b),
  );
}

function readableTheme(theme) {
  return theme
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function configureFilters() {
  const themes = allThemes();
  for (const theme of themes) {
    const option = document.createElement("option");
    option.value = theme;
    option.textContent = readableTheme(theme);
    els.themeSelect.append(option);
  }
  updateRangeLabel();
}

function filteredPuzzles() {
  const min = Number(els.ratingMin.value) || 0;
  const max = Number(els.ratingMax.value) || 3500;
  const theme = els.themeSelect.value;
  return puzzles.filter(
    (puzzle) =>
      puzzle.rating >= min &&
      puzzle.rating <= max &&
      (!theme || puzzle.themes.includes(theme)),
  );
}

function updateRangeLabel() {
  const min = Number(els.ratingMin.value) || 0;
  const max = Number(els.ratingMax.value) || 3500;
  els.rangeLabel.textContent = `${min}–${max}`;
}

function randomPuzzle(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function startNextPuzzle() {
  clearDrawings();
  puzzleEpoch += 1;
  const available = filteredPuzzles();
  if (!available.length) {
    setFeedback(
      "No puzzles match these filters. Widen your rating range or choose another theme.",
      "error",
    );
    els.nextButton.disabled = true;
    return;
  }

  const candidates = available.filter(
    (puzzle) => puzzle.id !== currentPuzzle?.id,
  );
  currentPuzzle = randomPuzzle(candidates.length ? candidates : available);
  game = new Chess(currentPuzzle.fen);
  solutionIndex = 0;
  orientation = game.turn() === "w" ? "b" : "w";
  selectedSquare = null;
  legalMoves = [];
  lastMove = null;
  hintLevel = 0;
  hintSquares = [];
  puzzleLocked = false;
  isRevealing = false;
  sessionNumber += 1;

  try {
    lastMove = playUci(currentPuzzle.moves[0]);
    solutionIndex = 1;
  } catch (error) {
    console.error("Invalid opening move in puzzle", currentPuzzle.id, error);
    setFeedback("This puzzle could not be loaded. Moving to another.", "error");
    currentPuzzle = null;
    startNextPuzzle();
    return;
  }

  els.puzzleNumber.textContent = `PUZZLE ${String(sessionNumber).padStart(3, "0")}`;
  els.puzzleRating.textContent = currentPuzzle.rating;
  els.orientationLabel.textContent = `${orientation === "w" ? "WHITE" : "BLACK"} TO MOVE`;
  els.turnDot.classList.toggle("black", orientation === "b");
  els.turnLabel.textContent = "Your move";
  els.nextButton.disabled = false;
  els.hintButton.disabled = false;
  els.solutionButton.disabled = false;
  setFeedback("Find the best move.");
  renderBoard();
  playSound("load");
}

function parseUci(uci) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(uci))
    throw new Error(`Invalid UCI move: ${uci}`);
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    ...(uci[4] ? { promotion: uci[4].toLowerCase() } : {}),
  };
}

function playUci(uci) {
  const move = game.move(parseUci(uci));
  if (!move) throw new Error(`Illegal UCI move: ${uci}`);
  return move;
}

function moveUci(move) {
  return `${move.from}${move.to}${move.promotion || ""}`.toLowerCase();
}

function renderBoard() {
  const board = game.board();
  const files = orientation === "w" ? [...FILES] : [...FILES].reverse();
  const ranks =
    orientation === "w" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const legalTargets = legalMoves.map((move) => move.to);
  els.chessboard.replaceChildren();
  els.chessboard.setAttribute(
    "aria-label",
    `${orientation === "w" ? "White" : "Black"} at bottom. Chess board.`,
  );

  for (const rank of ranks) {
    for (const file of files) {
      const squareName = `${file}${rank}`;
      const row = 8 - rank;
      const piece = board[row][FILES.indexOf(file)];
      const square = document.createElement("button");
      square.type = "button";
      square.className = `square ${(FILES.indexOf(file) + rank) % 2 === 1 ? "dark" : "light"}`;
      square.dataset.square = squareName;
      square.setAttribute("role", "gridcell");
      square.setAttribute("aria-label", squareLabel(squareName, piece));
      square.setAttribute(
        "aria-selected",
        selectedSquare === squareName ? "true" : "false",
      );
      if (
        lastMove &&
        (lastMove.from === squareName || lastMove.to === squareName)
      )
        square.classList.add("last-move");
      if (selectedSquare === squareName) square.classList.add("selected");
      if (hintSquares.includes(squareName)) square.classList.add("hint-square");
      if (legalTargets.includes(squareName)) {
        square.classList.add("legal-target");
        if (piece) square.classList.add("occupied-target");
      }

      if (
        (orientation === "w" && file === "a") ||
        (orientation === "b" && file === "h")
      ) {
        const rankLabel = document.createElement("span");
        rankLabel.className = "rank-label";
        rankLabel.textContent = rank;
        square.append(rankLabel);
      }
      if (
        (orientation === "w" && rank === 1) ||
        (orientation === "b" && rank === 8)
      ) {
        const fileLabel = document.createElement("span");
        fileLabel.className = "file-label";
        fileLabel.textContent = file;
        square.append(fileLabel);
      }

      if (piece) {
        const pieceElement = document.createElement("span");
        pieceElement.className = `piece ${piece.color === "w" ? "white" : "black"}`;
        pieceElement.textContent = PIECES[piece.color][piece.type];
        pieceElement.draggable =
          piece.color === orientation && !puzzleLocked && !isRevealing;
        pieceElement.setAttribute("aria-hidden", "true");
        pieceElement.addEventListener("dragstart", (event) => {
          if (!pieceElement.draggable) return event.preventDefault();
          selectedSquare = squareName;
          legalMoves = game.moves({ square: squareName, verbose: true });
          event.dataTransfer?.setData("text/plain", squareName);
          square.classList.add("selected");
          for (const move of legalMoves) {
            const target = els.chessboard.querySelector(
              `[data-square="${move.to}"]`,
            );
            target?.classList.add("legal-target");
            if (game.get(move.to)) target?.classList.add("occupied-target");
          }
        });
        square.append(pieceElement);
      }

      square.addEventListener("click", () => onSquareClick(squareName));
      square.addEventListener("dragover", (event) => event.preventDefault());
      square.addEventListener("drop", (event) => {
        event.preventDefault();
        const from =
          event.dataTransfer?.getData("text/plain") || selectedSquare;
        if (from) attemptMove(from, squareName);
      });
      els.chessboard.append(square);
    }
  }
  renderDrawings();
  els.chessboard.classList.toggle("draw-mode", drawMode);
}

function squarePosition(square) {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  return {
    x: orientation === "w" ? file : 7 - file,
    y: orientation === "w" ? 8 - rank : rank - 1,
  };
}

function renderDrawings() {
  const svgNamespace = "http://www.w3.org/2000/svg";
  els.chessboard.querySelector(".drawing-overlay")?.remove();
  const overlay = document.createElementNS(svgNamespace, "svg");
  overlay.classList.add("drawing-overlay");
  overlay.setAttribute("viewBox", "0 0 8 8");
  overlay.setAttribute("aria-hidden", "true");

  const defs = document.createElementNS(svgNamespace, "defs");
  for (const [colorName, color] of Object.entries(DRAWING_COLORS)) {
    const marker = document.createElementNS(svgNamespace, "marker");
    marker.setAttribute("id", `arrowhead-${colorName}`);
    marker.setAttribute("markerWidth", "5");
    marker.setAttribute("markerHeight", "5");
    marker.setAttribute("refX", "4.5");
    marker.setAttribute("refY", "2.5");
    marker.setAttribute("orient", "auto");
    marker.setAttribute("markerUnits", "strokeWidth");
    const head = document.createElementNS(svgNamespace, "path");
    head.setAttribute("d", "M 0 0 L 5 2.5 L 0 5 z");
    head.setAttribute("fill", color);
    marker.append(head);
    defs.append(marker);
  }
  overlay.append(defs);

  for (const drawing of drawings) {
    const color = DRAWING_COLORS[drawing.color];
    if (drawing.kind === "highlight") {
      const position = squarePosition(drawing.from);
      const highlight = document.createElementNS(svgNamespace, "rect");
      highlight.classList.add("drawing-highlight");
      highlight.setAttribute("x", position.x);
      highlight.setAttribute("y", position.y);
      highlight.setAttribute("width", "1");
      highlight.setAttribute("height", "1");
      highlight.setAttribute("fill", color);
      overlay.append(highlight);
      continue;
    }

    const start = squarePosition(drawing.from);
    const end = squarePosition(drawing.to);
    const arrow = document.createElementNS(svgNamespace, "line");
    arrow.classList.add("drawing-arrow");
    arrow.setAttribute("x1", start.x + 0.5);
    arrow.setAttribute("y1", start.y + 0.5);
    arrow.setAttribute("x2", end.x + 0.5);
    arrow.setAttribute("y2", end.y + 0.5);
    arrow.setAttribute("stroke", color);
    arrow.setAttribute("marker-end", `url(#arrowhead-${drawing.color})`);
    overlay.append(arrow);
  }

  els.chessboard.append(overlay);
}

function toggleDrawing(kind, from, to, color) {
  const existingIndex = drawings.findIndex(
    (drawing) =>
      drawing.kind === kind &&
      drawing.from === from &&
      drawing.to === to &&
      drawing.color === color,
  );
  if (existingIndex >= 0) drawings.splice(existingIndex, 1);
  else drawings.push({ kind, from, to, color });
  renderDrawings();
}

function clearDrawings() {
  drawingGesture = null;
  if (!drawings.length) return;
  drawings = [];
  renderDrawings();
}

function squareAtPoint(clientX, clientY) {
  const element = document.elementFromPoint(clientX, clientY);
  const square = element?.closest(".square");
  return square && els.chessboard.contains(square)
    ? square.dataset.square
    : null;
}

function drawingColor(event) {
  if (event.shiftKey) return "red";
  if (event.ctrlKey || event.altKey) return "blue";
  return "green";
}

function beginDrawing(event) {
  const isTouchDraw = event.pointerType === "touch" && drawMode;
  if (event.button !== 2 && !isTouchDraw) return;
  const from = squareAtPoint(event.clientX, event.clientY);
  if (!from) return;

  event.preventDefault();
  event.stopPropagation();
  drawingGesture = {
    pointerId: event.pointerId,
    from,
    color: drawingColor(event),
    pointerType: event.pointerType,
  };
  if (isTouchDraw) {
    suppressTouchClick = true;
    setTimeout(() => {
      suppressTouchClick = false;
    }, 500);
  }
  els.chessboard.setPointerCapture(event.pointerId);
}

function finishDrawing(event) {
  if (!drawingGesture || drawingGesture.pointerId !== event.pointerId) return;
  event.preventDefault();
  event.stopPropagation();
  const { from, color, pointerType } = drawingGesture;
  const to = squareAtPoint(event.clientX, event.clientY);
  drawingGesture = null;
  if (pointerType === "touch") suppressTouchClick = true;
  if (!to) return;
  toggleDrawing(from === to ? "highlight" : "arrow", from, to, color);
}

function cancelDrawing(event) {
  if (drawingGesture?.pointerId === event.pointerId) drawingGesture = null;
}

function animatePieceMove(from, to, duration) {
  const source = els.chessboard.querySelector(`[data-square="${from}"]`);
  const destination = els.chessboard.querySelector(`[data-square="${to}"]`);
  const piece = destination?.querySelector(".piece");
  if (!source || !destination || !piece) return;

  const sourceRect = source.getBoundingClientRect();
  const destinationRect = destination.getBoundingClientRect();
  piece.style.transition = `transform ${duration}ms ease-out`;
  piece.style.transform = `translate(${sourceRect.left - destinationRect.left}px, ${sourceRect.top - destinationRect.top}px)`;
  void piece.offsetWidth;
  requestAnimationFrame(() => {
    if (piece.isConnected) piece.style.transform = "translate(0, 0)";
  });
}

function squareLabel(square, piece) {
  const names = {
    k: "king",
    q: "queen",
    r: "rook",
    b: "bishop",
    n: "knight",
    p: "pawn",
  };
  const prefix = piece
    ? `${piece.color === "w" ? "White" : "Black"} ${names[piece.type]}, `
    : "Empty, ";
  return `${prefix}${square}`;
}

function onSquareClick(square) {
  if (puzzleLocked || isRevealing) return;
  if (selectedSquare && legalMoves.some((move) => move.to === square)) {
    attemptMove(selectedSquare, square);
    return;
  }
  const piece = game.get(square);
  if (piece?.color === orientation) {
    selectedSquare = square;
    legalMoves = game.moves({ square, verbose: true });
    hintSquares = [];
    renderBoard();
  } else {
    selectedSquare = null;
    legalMoves = [];
    renderBoard();
  }
}

async function attemptMove(from, to, promotion) {
  if (puzzleLocked || isRevealing) return;
  const moveEpoch = puzzleEpoch;
  const matches = game
    .moves({ square: from, verbose: true })
    .filter((move) => move.to === to);
  if (!matches.length) {
    selectedSquare = null;
    legalMoves = [];
    renderBoard();
    return;
  }

  let promotionPiece = promotion;
  if (matches.some((move) => move.promotion)) {
    promotionPiece ||= await choosePromotion(game.turn());
    if (moveEpoch !== puzzleEpoch || !promotionPiece) return;
  }
  const expected = currentPuzzle.moves[solutionIndex]?.toLowerCase();
  let played;
  try {
    played = game.move({
      from,
      to,
      ...(promotionPiece ? { promotion: promotionPiece } : {}),
    });
  } catch {
    played = null;
  }
  if (!played) return;

  clearDrawings();
  const actual = moveUci(played);
  if (actual !== expected) {
    selectedSquare = null;
    legalMoves = [];
    hintSquares = [];
    const previousLastMove = lastMove;
    lastMove = played;
    isRevealing = true;
    setFeedback("Not quite. Try again.", "error");
    playSound("wrong");
    renderBoard();
    animatePieceMove(played.from, played.to, 220);
    stats.totalAttempts += 1;
    stats.streak = 0;
    updateRating(false);
    saveStats();
    renderStats();
    await new Promise((resolve) => setTimeout(resolve, 450));
    if (moveEpoch !== puzzleEpoch) return;
    game.undo();
    lastMove = previousLastMove;
    isRevealing = false;
    renderBoard();
    animatePieceMove(played.to, played.from, 180);
    return;
  }

  lastMove = played;
  selectedSquare = null;
  legalMoves = [];
  hintSquares = [];
  solutionIndex += 1;
  playSound("move");
  renderBoard();

  if (solutionIndex >= currentPuzzle.moves.length) {
    completePuzzle();
    return;
  }

  els.turnLabel.textContent = "Opponent's reply";
  setFeedback("Good move. The reply is automatic.", "success");
  await new Promise((resolve) => setTimeout(resolve, 420));
  if (moveEpoch !== puzzleEpoch || puzzleLocked || !currentPuzzle) return;
  try {
    lastMove = playUci(currentPuzzle.moves[solutionIndex]);
    solutionIndex += 1;
    renderBoard();
    playSound("move");
    if (solutionIndex >= currentPuzzle.moves.length) {
      completePuzzle();
    } else {
      els.turnLabel.textContent = "Your move";
      setFeedback("Your turn. Find the next move.");
    }
  } catch (error) {
    console.error("Invalid reply in puzzle", currentPuzzle.id, error);
    puzzleLocked = true;
    setFeedback("This puzzle has an invalid reply. Skip to continue.", "error");
  }
}

function choosePromotion(color) {
  return new Promise((resolve) => {
    els.promotionOptions.replaceChildren();
    for (const type of ["q", "r", "b", "n"]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "promotion-choice";
      button.textContent = PIECES[color][type];
      button.setAttribute(
        "aria-label",
        `Promote to ${{ q: "queen", r: "rook", b: "bishop", n: "knight" }[type]}`,
      );
      button.addEventListener(
        "click",
        () => {
          els.promotionDialog.close();
          resolve(type);
        },
        { once: true },
      );
      els.promotionOptions.append(button);
    }
    els.promotionDialog.addEventListener("close", () => resolve(null), {
      once: true,
    });
    els.promotionDialog.showModal();
  });
}

function updateRating(wasCorrect) {
  const expected =
    1 / (1 + 10 ** ((currentPuzzle.rating - stats.rating) / 400));
  stats.rating = Math.max(
    100,
    Math.round(stats.rating + 24 * ((wasCorrect ? 1 : 0) - expected)),
  );
}

function completePuzzle() {
  puzzleLocked = true;
  stats.solved += 1;
  stats.totalAttempts += 1;
  stats.correctAttempts += 1;
  stats.streak += 1;
  stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
  updateRating(true);
  saveStats();
  renderStats();
  els.turnLabel.textContent = "Puzzle solved";
  setFeedback("Brilliant. Puzzle solved.", "success");
  els.nextButton.disabled = false;
  els.hintButton.disabled = true;
  els.solutionButton.disabled = true;
  playSound("success");
}

function showHint() {
  if (puzzleLocked || isRevealing || !currentPuzzle) return;
  const move = parseUci(currentPuzzle.moves[solutionIndex]);
  hintLevel = Math.min(hintLevel + 1, 2);
  hintSquares = hintLevel === 1 ? [move.from] : [move.from, move.to];
  setFeedback(
    hintLevel === 1
      ? `Look at the piece on ${move.from}.`
      : `Try moving from ${move.from} to ${move.to}.`,
    "hint",
  );
  renderBoard();
}

async function showSolution() {
  if (puzzleLocked || isRevealing || !currentPuzzle) return;
  const revealEpoch = puzzleEpoch;
  isRevealing = true;
  els.hintButton.disabled = true;
  els.solutionButton.disabled = true;
  els.nextButton.disabled = true;
  setFeedback("Showing the solution…", "hint");
  while (solutionIndex < currentPuzzle.moves.length) {
    await new Promise((resolve) => setTimeout(resolve, 520));
    if (revealEpoch !== puzzleEpoch || !currentPuzzle) return;
    try {
      lastMove = playUci(currentPuzzle.moves[solutionIndex]);
      solutionIndex += 1;
      renderBoard();
      playSound("move");
    } catch (error) {
      console.error("Invalid solution move", error);
      break;
    }
  }
  puzzleLocked = true;
  isRevealing = false;
  stats.totalAttempts += 1;
  stats.streak = 0;
  updateRating(false);
  saveStats();
  renderStats();
  els.turnLabel.textContent = "Solution shown";
  els.nextButton.disabled = false;
  setFeedback("Solution revealed. Ready for the next one?", "hint");
}

function playSound(kind) {
  if (!soundEnabled) return;
  try {
    audioContext ||= new AudioContext();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const frequencies = { move: 420, success: 660, wrong: 190, load: 320 };
    oscillator.type = kind === "wrong" ? "triangle" : "sine";
    oscillator.frequency.value = frequencies[kind] || 360;
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      kind === "success" ? 0.075 : 0.035,
      audioContext.currentTime + 0.012,
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      audioContext.currentTime + (kind === "success" ? 0.24 : 0.1),
    );
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(
      audioContext.currentTime + (kind === "success" ? 0.25 : 0.11),
    );
  } catch {
    // Audio is optional; the trainer remains fully usable when it is unavailable.
  }
}

function startBackgroundMusic() {
  if (backgroundMusicStarted) return;
  backgroundMusicStarted = true;

  const firstVideoId = YOUTUBE_VIDEO_IDS[0];
  if (!firstVideoId) {
    backgroundMusicStarted = false;
    els.musicStatus.textContent = "The regular video list is unavailable. Please reload the page.";
    console.error("The synced YouTube video list is empty.");
    return;
  }

  const playerUrl = new URL(
    `https://www.youtube.com/embed/${encodeURIComponent(firstVideoId)}`,
  );
  const remainingVideoIds = YOUTUBE_VIDEO_IDS.slice(1);
  if (remainingVideoIds.length > 0) {
    playerUrl.searchParams.set("playlist", remainingVideoIds.join(","));
  }
  playerUrl.searchParams.set("autoplay", "1");
  playerUrl.searchParams.set("loop", "1");
  playerUrl.searchParams.set("playsinline", "1");
  playerUrl.searchParams.set("origin", window.location.origin);

  const iframe = document.createElement("iframe");
  iframe.src = playerUrl.toString();
  iframe.title = "JaroszTM regular music videos";
  iframe.allow = "autoplay; encrypted-media; picture-in-picture; web-share";
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  els.musicPlayer.replaceChildren(iframe);
  els.musicStatus.textContent =
    "If playback does not start, press Play in the YouTube player.";
}

function applyAppearance() {
  document.documentElement.classList.toggle("dark", Boolean(stats.dark));
  document.body.classList.toggle("dark", Boolean(stats.dark));
  document.body.classList.remove("board-theme-ocean", "board-theme-mono");
  if (stats.boardTheme !== "classic")
    document.body.classList.add(`board-theme-${stats.boardTheme}`);
  els.themeToggle.setAttribute(
    "aria-label",
    stats.dark ? "Switch to light mode" : "Switch to dark mode",
  );
  els.soundToggle.setAttribute(
    "aria-label",
    soundEnabled
      ? "Mute puzzle sound effects"
      : "Enable puzzle sound effects",
  );
  els.soundToggle.textContent = soundEnabled ? "♫" : "♪";
  els.boardTheme.value = stats.boardTheme;
}

function resetProgress() {
  if (
    !window.confirm(
      "Reset your rating, streaks, and solved count? This cannot be undone.",
    )
  )
    return;
  stats = {
    ...stats,
    rating: 1200,
    streak: 0,
    bestStreak: 0,
    solved: 0,
    correctAttempts: 0,
    totalAttempts: 0,
  };
  saveStats();
  renderStats();
  showToast("Progress reset.");
}

els.nextButton.addEventListener("click", startNextPuzzle);
els.skipButton.addEventListener("click", () => {
  stats.streak = 0;
  saveStats();
  renderStats();
  startNextPuzzle();
});
els.hintButton.addEventListener("click", showHint);
els.solutionButton.addEventListener("click", showSolution);
els.flipButton.addEventListener("click", () => {
  clearDrawings();
  orientation = orientation === "w" ? "b" : "w";
  renderBoard();
});
els.drawModeButton.addEventListener("click", () => {
  drawMode = !drawMode;
  els.drawModeButton.setAttribute("aria-pressed", String(drawMode));
  els.chessboard.classList.toggle("draw-mode", drawMode);
});
els.clearDrawingsButton.addEventListener("click", clearDrawings);
els.ratingMin.addEventListener("change", () => {
  updateRangeLabel();
  startNextPuzzle();
});
els.ratingMax.addEventListener("change", () => {
  updateRangeLabel();
  startNextPuzzle();
});
els.themeSelect.addEventListener("change", startNextPuzzle);
els.boardTheme.addEventListener("change", () => {
  stats.boardTheme = els.boardTheme.value;
  applyAppearance();
  saveStats();
});
els.themeToggle.addEventListener("click", () => {
  stats.dark = !stats.dark;
  applyAppearance();
  saveStats();
});
els.soundToggle.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  stats.sound = soundEnabled;
  applyAppearance();
  saveStats();
  if (soundEnabled) playSound("move");
});
els.resetButton.addEventListener("click", resetProgress);
document.addEventListener("pointerdown", startBackgroundMusic, { capture: true });
document.addEventListener("keydown", startBackgroundMusic, { capture: true });
document.addEventListener(
  "contextmenu",
  (event) => {
    if (els.chessboard.contains(event.target)) event.preventDefault();
  },
  true,
);
els.chessboard.addEventListener("pointerdown", beginDrawing);
els.chessboard.addEventListener("pointerup", finishDrawing);
els.chessboard.addEventListener("pointercancel", cancelDrawing);
els.chessboard.addEventListener(
  "click",
  (event) => {
    if (suppressTouchClick && event.pointerType === "touch") {
      suppressTouchClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.button === 0) clearDrawings();
  },
  true,
);
document.addEventListener("keydown", (event) => {
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    els.promotionDialog.open
  )
    return;
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(target.tagName)
  ) {
    if (event.key.toLowerCase() === "c") {
      clearDrawings();
      return;
    }
    if (event.key === "Escape") {
      selectedSquare = null;
      legalMoves = [];
      renderBoard();
    }
    return;
  }
  if (event.key.toLowerCase() === "n") startNextPuzzle();
  if (event.key.toLowerCase() === "h") showHint();
  if (event.key.toLowerCase() === "f") els.flipButton.click();
  if (event.key.toLowerCase() === "c") clearDrawings();
  if (event.key === "Escape") {
    selectedSquare = null;
    legalMoves = [];
    renderBoard();
  }
});

soundEnabled = stats.sound;
applyAppearance();
renderStats();

try {
  const response = await fetch("./puzzles.json");
  if (!response.ok)
    throw new Error(`Could not load puzzles.json (${response.status})`);
  puzzles = await response.json();
  if (!Array.isArray(puzzles) || !puzzles.length)
    throw new Error("puzzles.json contains no puzzles");
  configureFilters();
  startNextPuzzle();
} catch (error) {
  console.error(error);
  setFeedback(
    "Couldn't load puzzles. Run a local web server and open the page over http://.",
    "error",
  );
  els.nextButton.disabled = true;
  els.hintButton.disabled = true;
  els.solutionButton.disabled = true;
}
