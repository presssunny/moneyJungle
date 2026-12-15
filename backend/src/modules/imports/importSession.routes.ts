import { Router } from "express";
import { z } from "zod";
import { gateAuth } from "../../middlewares/gateAuth.middleware";
import { STATEMENT_KINDS, uploadFile } from "../../middlewares/upload.middleware";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiError } from "../../utils/ApiError";
import { importRows } from "./importRows.service";
import { importSessions } from "./importSession.service";
export const importSessionRoutes=Router();
importSessionRoutes.use(gateAuth);
const id=(value:unknown)=>z.string().uuid().parse(value);
importSessionRoutes.get("/",asyncHandler(async(req,res)=>{res.json(await importSessions.list(req.userId!));}));
importSessionRoutes.post("/",...uploadFile(STATEMENT_KINDS),asyncHandler(async(req,res)=>{
  if(!req.file) throw ApiError.badRequest("יש לצרף קובץ");
  let answers:unknown={}; try { answers=JSON.parse(req.body.answers??"{}"); } catch { throw ApiError.badRequest("פרטי הייבוא אינם תקינים"); }
  res.status(201).json(await importSessions.create(req.userId!,Buffer.from(req.file.originalname,"latin1").toString("utf8"),req.file.buffer,answers));
}));
importSessionRoutes.get("/:id",asyncHandler(async(req,res)=>{res.json(await importSessions.get(req.userId!,id(req.params.id)));}));
importSessionRoutes.patch("/:id/answers",asyncHandler(async(req,res)=>{const body=z.object({version:z.number().int().nonnegative(),answers:z.unknown()}).parse(req.body);res.json(await importSessions.answer(req.userId!,id(req.params.id),body.version,body.answers));}));
importSessionRoutes.post("/:id/commit",asyncHandler(async(req,res)=>{const body=z.object({version:z.number().int().nonnegative(),acceptCommitments:z.array(z.string().max(160)).max(200).default([])}).parse(req.body);res.json(await importSessions.commit(req.userId!,id(req.params.id),body.version,body.acceptCommitments));}));
importSessionRoutes.post("/:id/complete",asyncHandler(async(req,res)=>{res.json(await importSessions.finish(req.userId!,id(req.params.id)));}));
importSessionRoutes.post("/:id/cancel",asyncHandler(async(req,res)=>{res.json(await importSessions.cancel(req.userId!,id(req.params.id)));}));

const rowView=z.object({filter:z.enum(["review","duplicate","include"]).optional(),match:z.enum(["exact","near"]).optional(),card:z.string().regex(/^\d{4}$/).optional()});
importSessionRoutes.get("/:id/rows",asyncHandler(async(req,res)=>{const {filter,match,card}=rowView.parse(req.query);res.json(await importRows.list(req.userId!,id(req.params.id),z.coerce.number().int().min(1).default(1).parse(req.query.page),{filter,match,card}));}));
importSessionRoutes.post("/:id/rows/decisions",asyncHandler(async(req,res)=>{res.json(await importRows.decide(req.userId!,id(req.params.id),req.body));}));
importSessionRoutes.patch("/:id/rows/:row",asyncHandler(async(req,res)=>{res.json(await importRows.edit(req.userId!,id(req.params.id),z.coerce.number().int().positive().parse(req.params.row),req.body));}));
