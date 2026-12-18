"use server";

import { revalidatePath } from "next/cache";
import { attempt } from "@/lib/action";
import type { EventStatus } from "@/lib/db/schema";
import {
  createEvent, deleteCategory, deleteEvent, saveCategory, savePromo, setEventStatus, updateEvent,
  type CategoryInput, type EventInput, type PromoInput,
} from "@/lib/events";

// The dashboard, the editor and the public event page all read these rows.
const refresh = () => revalidatePath("/", "layout");
async function run<T>(name: string, work: Parameters<typeof attempt<T>>[1]) {
  const result = await attempt(name, work);
  if (result.ok) refresh();
  return result;
}

export const createEventAction = async (input: EventInput) => run("events.create", ({ user }) => createEvent(user.id, input));
export const updateEventAction = async (eventId: string, input: EventInput) => run("events.update", ({ user }) => updateEvent(user.id, eventId, input));
export const setEventStatusAction = async (eventId: string, status: EventStatus) => run("events.status", ({ user }) => setEventStatus(user.id, eventId, status));
export const deleteEventAction = async (eventId: string) => run("events.delete", ({ user }) => deleteEvent(user.id, eventId));
export const saveCategoryAction = async (eventId: string, input: CategoryInput) => run("categories.save", ({ user }) => saveCategory(user.id, eventId, input));
export const deleteCategoryAction = async (eventId: string, categoryId: string) => run("categories.delete", ({ user }) => deleteCategory(user.id, eventId, categoryId));
export const savePromoAction = async (eventId: string, input: PromoInput) => run("promos.save", ({ user }) => savePromo(user.id, eventId, input));
