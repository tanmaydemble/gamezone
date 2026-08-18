"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BOARD_SIZE, cellAt, chipAt, describeCard, legalTargets, lockedCells } from "@gamezone/shared";
import type { CardId, Coord, SequenceGameView } from "@gamezone/shared";
import { teamColor } from "../../lib/config";
import CardFace from "./CardFace";

/** Board pixel size at scale 1. The whole grid is one transform away from this. */
const CELL = 68;
const GAP = 4;
const PAD = 10;
const BOARD_PX = BOARD_SIZE * CELL + (BOARD_SIZE - 1) * GAP + PAD * 2;

const MIN_SCALE = 0.3;
const MAX_SCALE = 2.4;
const clampScale = (value: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));

const key = ({ row, col }: Coord) => `${row},${col}`;

interface Props {
  view: SequenceGameView;
  /** The card the player has picked up, which decides what's highlighted. */
  selectedCard: CardId | null;
  onCellTap: (cell: Coord) => void;
}

export default function SequenceBoard({ view, selectedCard, onCellTap }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.55);
  /** Where to leave the scroll offset once the new scale has been laid out. */
  const anchor = useRef<{ cx: number; cy: number; x: number; y: number } | null>(null);
  /** Set while a mouse drag is panning, so the pointerup isn't read as a tap. */
  const panned = useRef(false);

  /** Viewport size, so a board smaller than the screen can be centred in it. */
  const [box, setBox] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setBox({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const locked = lockedCells(view);
  const targets = new Set(selectedCard ? legalTargets(view, selectedCard).map(key) : []);

  /** Zoom to `next`, keeping the content under (x, y) — viewport coords — still. */
  const zoomTo = useCallback((next: number, clientX?: number, clientY?: number) => {
    const el = scrollRef.current;
    if (!el) return;
    setScale((current) => {
      const target = clampScale(next);
      if (target === current) return current;
      const rect = el.getBoundingClientRect();
      const x = (clientX ?? rect.left + rect.width / 2) - rect.left;
      const y = (clientY ?? rect.top + rect.height / 2) - rect.top;
      anchor.current = { cx: (el.scrollLeft + x) / current, cy: (el.scrollTop + y) / current, x, y };
      return target;
    });
  }, []);

  /** Shrink to fit whichever side is tighter, so the whole board is on screen. */
  const fit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const next = clampScale(Math.min(el.clientWidth / BOARD_PX, el.clientHeight / BOARD_PX));
    anchor.current = null;
    setScale(next);
    el.scrollTo({ left: 0, top: 0 });
  }, []);

  // Start fitted. Deliberately mount-only: a later resize (phone rotate, keyboard
  // opening) must not throw away a zoom the player set themselves.
  useEffect(fit, [fit]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const held = anchor.current;
    if (!el || !held) return;
    anchor.current = null;
    el.scrollLeft = held.cx * scale - held.x;
    el.scrollTop = held.cy * scale - held.y;
  }, [scale]);

  // Wheel + pinch need non-passive listeners to be able to preventDefault, which
  // React's onWheel/onTouchMove props can't give us.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      // Plain wheel/trackpad keeps scrolling the board; ctrl (or pinch on a
      // trackpad, which arrives as ctrl+wheel) zooms.
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(scale * Math.exp(-event.deltaY / 240), event.clientX, event.clientY);
    };

    let pinch: { distance: number; scale: number } | null = null;
    const spread = (touches: TouchList) => {
      const [a, b] = [touches[0]!, touches[1]!];
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      pinch = { distance: spread(event.touches), scale };
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      zoomTo(
        (pinch.scale * spread(event.touches)) / pinch.distance,
        (a.clientX + b.clientX) / 2,
        (a.clientY + b.clientY) / 2,
      );
    };
    const endPinch = () => {
      pinch = null;
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", endPinch);
    el.addEventListener("touchcancel", endPinch);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", endPinch);
      el.removeEventListener("touchcancel", endPinch);
    };
  }, [scale, zoomTo]);

  /**
   * Drag-to-pan, mouse only: a finger already pans the board with native
   * scrolling, and hijacking it here would fight that.
   */
  function startPan(event: React.PointerEvent<HTMLDivElement>) {
    const el = scrollRef.current;
    if (!el || event.pointerType !== "mouse" || event.button !== 0) return;
    const start = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
    panned.current = false;

    const move = (e: PointerEvent) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!panned.current && Math.hypot(dx, dy) < 6) return;
      panned.current = true;
      el.scrollLeft = start.left - dx;
      el.scrollTop = start.top - dy;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const percent = Math.round(scale * 100);

  return (
    <div className="board-wrap">
      <div className="board-scroll" ref={scrollRef} onPointerDown={startPan}>
        <div
          style={{
            width: BOARD_PX * scale,
            height: BOARD_PX * scale,
            // Margins rather than flex/grid centring: those make the overflowing
            // top-left corner unreachable once you zoom past the viewport.
            marginLeft: Math.max(0, (box.width - BOARD_PX * scale) / 2),
            marginTop: Math.max(0, (box.height - BOARD_PX * scale) / 2),
          }}
        >
          <div
            className="board-grid"
            style={{
              width: BOARD_PX,
              height: BOARD_PX,
              padding: PAD,
              gap: GAP,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
          >
            {BOARD_LAYOUT_CELLS.map((cell) => {
              const card = cellAt(cell);
              const chip = chipAt(view, cell);
              const isTarget = targets.has(key(cell));
              const isLast = view.lastPlaced && key(view.lastPlaced) === key(cell);
              const inSequence = locked.has(key(cell));
              const classes = [
                "cell",
                card === null ? "free" : "",
                isTarget ? "target" : "",
                isLast ? "last" : "",
                inSequence ? "in-sequence" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button
                  key={key(cell)}
                  className={classes}
                  // A pan that ends over a cell must not also play a card there.
                  onClick={() => {
                    if (panned.current) return;
                    onCellTap(cell);
                  }}
                  aria-label={
                    card === null
                      ? "free corner"
                      : `${describeCard(card)}${chip === null ? "" : ", taken"}`
                  }
                >
                  {card === null ? <span className="free-mark">FREE</span> : <CardFace id={card} dim={chip !== null} />}
                  {chip !== null && (
                    <span
                      className={`board-chip${inSequence ? " locked" : ""}`}
                      style={{ background: teamColor(chip) }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="zoom-bar">
        <button className="icon-square" onClick={() => zoomTo(scale / 1.25)} aria-label="Zoom out">
          −
        </button>
        <button className="linkish zoom-pct" onClick={fit} title="Fit the board on screen">
          {percent}%
        </button>
        <button className="icon-square" onClick={() => zoomTo(scale * 1.25)} aria-label="Zoom in">
          +
        </button>
      </div>
    </div>
  );
}

/** Every coordinate once, top-left to bottom-right, so render order is fixed. */
const BOARD_LAYOUT_CELLS: Coord[] = Array.from({ length: BOARD_SIZE * BOARD_SIZE }, (_, index) => ({
  row: Math.floor(index / BOARD_SIZE),
  col: index % BOARD_SIZE,
}));
