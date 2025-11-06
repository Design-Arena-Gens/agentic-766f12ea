import type { NextApiRequest, NextApiResponse } from "next";
import { getGameEngine } from "../../../server/gameEngine";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const { id } = req.query;
  if (!id || typeof id !== "string") {
    res.status(400).json({ error: "Game id required" });
    return;
  }

  const engine = getGameEngine();
  const game = engine.getGame(id);
  if (!game) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  res.status(200).json({ game });
}
