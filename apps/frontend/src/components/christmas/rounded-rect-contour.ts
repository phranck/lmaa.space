/**
 * The outline of a box with rounded corners, offset outward and closed, as the
 * line a garland and its fairy lights follow around the hero search and the
 * support prompt.
 *
 * Coordinates are in pixels with the origin at the box's top left corner, `x`
 * to the right and `y` down. The contour starts where the top edge leaves the
 * top left corner and runs clockwise: along the top, down the right side, back
 * along the bottom and up the left side.
 */

/** One sampled point of the contour. */
export interface ContourPoint {
  /** Horizontal position in pixels. */
  readonly x: number;
  /** Vertical position in pixels. */
  readonly y: number;
  /** Direction of travel along the contour, in radians: `0` points right, `PI / 2` points down. */
  readonly angle: number;
  /** Horizontal part of the unit normal pointing away from the box. */
  readonly normalX: number;
  /** Vertical part of the unit normal pointing away from the box. */
  readonly normalY: number;
  /** Distance travelled along the contour from its start, in pixels. */
  readonly distance: number;
}

/** A sampled contour and its full length. */
export interface SampledContour {
  /** Points from the start of the contour round to just before it closes, `step` pixels apart. */
  readonly points: readonly ContourPoint[];
  /** Length of the whole closed contour in pixels. */
  readonly length: number;
}

/**
 * The box a contour runs around, as measured in the browser.
 *
 * @property width - Width in pixels.
 * @property height - Height in pixels.
 * @property radius - Corner radius in pixels. A radius beyond half the shorter
 *   side is drawn as half the shorter side, the way CSS draws it.
 */
export interface RoundedBox {
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

/** A quarter turn, the arc each corner covers. */
const QUARTER_TURN = Math.PI / 2;

/**
 * One piece of the contour: a straight edge or a corner arc.
 *
 * @property length - Length of the piece in pixels.
 * @property at - The point at a distance along the piece, from `0` to `length`.
 */
interface ContourPiece {
  readonly length: number;
  readonly at: (along: number) => Omit<ContourPoint, "distance">;
}

/**
 * A straight edge travelling in one direction, with its normal a quarter turn
 * to the left of travel, which points away from a box walked clockwise.
 *
 * @param startX - Where the edge starts, horizontally.
 * @param startY - Where the edge starts, vertically.
 * @param angle - Direction of travel in radians.
 * @param length - Length in pixels.
 * @returns The piece.
 */
function edge(startX: number, startY: number, angle: number, length: number): ContourPiece {
  const directionX = Math.cos(angle);
  const directionY = Math.sin(angle);
  return {
    length,
    at: (along) => ({
      x: startX + directionX * along,
      y: startY + directionY * along,
      angle,
      normalX: directionY,
      normalY: -directionX,
    }),
  };
}

/**
 * A quarter arc around a corner, travelled clockwise.
 *
 * @param centerX - Horizontal center of the corner's circle.
 * @param centerY - Vertical center of the corner's circle.
 * @param radius - Radius of the offset arc in pixels.
 * @param startTheta - Angle on the circle where the arc starts: `0` is the rightmost point, `PI / 2` the lowest.
 * @returns The piece.
 */
function arc(centerX: number, centerY: number, radius: number, startTheta: number): ContourPiece {
  return {
    length: QUARTER_TURN * radius,
    at: (along) => {
      const theta = startTheta + (radius > 0 ? along / radius : 0);
      const normalX = Math.cos(theta);
      const normalY = Math.sin(theta);
      return {
        x: centerX + normalX * radius,
        y: centerY + normalY * radius,
        angle: theta + QUARTER_TURN,
        normalX,
        normalY,
      };
    },
  };
}

/**
 * Samples the closed contour around a rounded box every `step` pixels.
 *
 * @param box - The box's measured size and corner radius.
 * @param offset - How far the contour lies outside the box's edge, in pixels.
 * @param step - Distance between two samples in pixels.
 * @returns The samples and the contour's full length.
 */
export function sampleRoundedRectContour(
  box: RoundedBox,
  offset: number,
  step: number,
): SampledContour {
  const { width, height } = box;
  const corner = Math.min(box.radius, width / 2, height / 2);
  const radius = corner + offset;
  const across = width - 2 * corner;
  const down = height - 2 * corner;
  const pieces: ContourPiece[] = [
    edge(corner, -offset, 0, across),
    arc(width - corner, corner, radius, -QUARTER_TURN),
    edge(width + offset, corner, QUARTER_TURN, down),
    arc(width - corner, height - corner, radius, 0),
    edge(width - corner, height + offset, Math.PI, across),
    arc(corner, height - corner, radius, QUARTER_TURN),
    edge(-offset, height - corner, -QUARTER_TURN, down),
    arc(corner, corner, radius, Math.PI),
  ];
  const length = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const points: ContourPoint[] = [];
  let pieceIndex = 0;
  let pieceStart = 0;
  for (let distance = 0; distance < length; distance += step) {
    while (pieceIndex < pieces.length - 1 && distance > pieceStart + pieces[pieceIndex].length) {
      pieceStart += pieces[pieceIndex].length;
      pieceIndex++;
    }
    points.push({ ...pieces[pieceIndex].at(distance - pieceStart), distance });
  }
  return { points, length };
}
