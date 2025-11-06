import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { getGameEngine } from "../../../server/gameEngine";

const payloadSchema = z.object({
  gameId: z.string().min(1),
  seconds: z.number().min(1).max(5)
});

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const parse = payloadSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: parse.error.flatten() });
    return;
  }

  const engine = getGameEngine();
  engine.updateCallInterval(parse.data.gameId, parse.data.seconds);
  res.status(200).json({ success: true });
}
