import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { getGameEngine } from "../../server/gameEngine";

const seatSchema = z.object({
  playerId: z.string().min(1),
  playerName: z.string().min(1),
  lobbyId: z.string().min(1),
  gameId: z.string().min(1),
  seatNumber: z.number().min(1).max(15)
});

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const parse = seatSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: parse.error.flatten() });
    return;
  }

  const engine = getGameEngine();
  const result = engine.joinSeat(parse.data);
  if (!result.success) {
    res.status(400).json({ error: result.message ?? "seat_failed" });
    return;
  }

  res.status(200).json({ success: true });
}
