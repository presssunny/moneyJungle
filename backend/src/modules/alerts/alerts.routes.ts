import { Router } from "express";
import { gateAuth } from "../../middlewares/gateAuth.middleware";
import { validate } from "../../middlewares/validation.middleware";
import { asyncHandler } from "../../utils/asyncHandler";
import { idParamSchema } from "../../utils/validation.utils";
import { alertsController } from "./alerts.controller";
import { notifications } from "./notifications.service";

export const alertsRoutes = Router();

alertsRoutes.use(gateAuth);
alertsRoutes.get("/", alertsController.list);
alertsRoutes.get("/preferences", asyncHandler(async (req, res) => { res.json(await notifications.getPreferences(req.userId!)); }));
alertsRoutes.put("/preferences", asyncHandler(async (req, res) => { res.json(await notifications.setPreferences(req.userId!, req.body)); }));
alertsRoutes.post("/read", asyncHandler(async (req, res) => { res.json(await notifications.markRead(req.userId!, req.body)); }));
alertsRoutes.post("/dismiss", asyncHandler(async (req, res) => { res.json(await notifications.dismiss(req.userId!, req.body)); }));
alertsRoutes.post("/snooze", asyncHandler(async (req, res) => { res.json(await notifications.snooze(req.userId!, req.body)); }));
alertsRoutes.patch("/read-all", alertsController.markAllRead);
alertsRoutes.patch("/:id/read", validate({ params: idParamSchema }), alertsController.markRead);
alertsRoutes.delete("/:id", validate({ params: idParamSchema }), alertsController.remove);
