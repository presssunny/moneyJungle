import { prisma } from "../../config/database";
import { categoryAssignment } from "./assignment.service";
import { ApiError } from "../../utils/ApiError";
import { categoriesRepository } from "./categories.repository";
import {
  AssignCategoryBody,
  CreateCategoryBody,
  CreateRuleBody,
  UpdateCategoryBody,
  UpdateRuleBody,
} from "./categories.validation";

/** One canonical category per name among what she sees: a second "דלק" would split her budget and reports in two. */
async function assertUniqueName(userId: number, name: string, type: string, exceptId?: number) {
  const twin = await prisma.category.findFirst({ where: { name, type, OR: [{ userId }, { userId: null }], ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (twin) throw ApiError.conflict(`כבר קיימת קטגוריה בשם "${twin.name}"`);
}

/** Only her own categories change: a system category is shared by every user, so it is read-only to each of them. */
async function ownedCategory(userId: number, id: number) {
  const existing = await categoriesRepository.findById(userId, id);
  if (!existing) throw ApiError.notFound("הקטגוריה לא נמצאה");
  if (existing.userId !== userId) throw ApiError.forbidden("קטגוריית מערכת משותפת לכל המשתמשים ואי אפשר לשנות אותה — אפשר ליצור קטגוריה משלך");
  return existing;
}

export const categoriesService = {
  list(userId: number, type?: string) {
    return categoriesRepository.findAll(userId, type);
  },

  async create(userId: number, body: CreateCategoryBody) {
    await assertUniqueName(userId, body.name, body.type);
    return categoriesRepository.create(userId, {
      name: body.name,
      type: body.type,
      color: body.color ?? null,
      icon: body.icon ?? null,
    });
  },

  async update(userId: number, id: number, body: UpdateCategoryBody) {
    const existing = await ownedCategory(userId, id);
    if (body.name !== undefined || body.type !== undefined) await assertUniqueName(userId, body.name ?? existing.name, body.type ?? existing.type, id);
    return categoriesRepository.update(id, body);
  },

  async remove(userId: number, id: number) {
    const existing = await ownedCategory(userId, id);
    if (existing.isDefault) {
      throw ApiError.badRequest("לא ניתן למחוק קטגוריית ברירת מחדל");
    }
    await categoriesRepository.delete(id);
  },

  /** Moves her chosen rows to one category, with the reach she chose (M7.5b — see assignment.service). */
  assign(userId: number, body: AssignCategoryBody) {
    return categoryAssignment.apply(userId, body);
  },

  listRules(userId: number) {
    return categoriesRepository.findAllRules(userId);
  },

  async createRule(userId: number, body: CreateRuleBody) {
    const category = await categoriesRepository.findById(userId, body.categoryId);
    if (!category) throw ApiError.badRequest("הקטגוריה לא נמצאה");
    return categoriesRepository.createRule(userId, { keyword: body.keyword, categoryId: body.categoryId, ...(body.matchType ? { matchType: body.matchType } : {}) });
  },

  async updateRule(userId: number, id: number, body: UpdateRuleBody) {
    const existing = await categoriesRepository.findRuleById(userId, id);
    if (!existing) throw ApiError.notFound("החוק לא נמצא");
    if (body.categoryId !== undefined) {
      const category = await categoriesRepository.findById(userId, body.categoryId);
      if (!category) throw ApiError.badRequest("הקטגוריה לא נמצאה");
    }
    return categoriesRepository.updateRule(id, body);
  },

  async removeRule(userId: number, id: number) {
    const existing = await categoriesRepository.findRuleById(userId, id);
    if (!existing) throw ApiError.notFound("החוק לא נמצא");
    await categoriesRepository.deleteRule(id);
  },
};
