import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { IdParam, validatedParams } from "../../utils/validation.utils";
import { alertsService } from "./alerts.service";
import { listQuery, notifications } from "./notifications.service";

export const alertsController = {
  list: asyncHandler(async (req: Request, res: Response) => {
    res.json(await notifications.list(req.userId!, listQuery.parse(req.query)));
  }),

  markRead: asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await alertsService.markRead(req.userId!, id));
  }),

  markAllRead: asyncHandler(async (req: Request, res: Response) => {
    await alertsService.markAllRead(req.userId!);
    res.json({ ok: true });
  }),

  remove: asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    await alertsService.remove(req.userId!, id);
    res.json({ ok: true });
  }),
};
