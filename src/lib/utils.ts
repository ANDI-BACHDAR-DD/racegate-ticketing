import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

const idr = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export const formatRupiah = (value: number) => idr.format(value).replace(/\u00a0/g, " ");

const number = new Intl.NumberFormat("id-ID");
export const formatNumber = (value: number) => number.format(value);

const dateFormat = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const shortDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
export const formatDate = (d: Date | string) => dateFormat.format(new Date(d));
export const formatShortDate = (d: Date | string) => shortDate.format(new Date(d));
