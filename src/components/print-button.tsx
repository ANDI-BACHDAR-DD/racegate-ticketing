"use client";

import { Printer } from "lucide-react";
import { Button } from "./ui/button";

/** The browser's print dialog also offers "Save as PDF", so one button covers both. */
export function PrintButton() {
  return <Button onClick={() => window.print()}><Printer aria-hidden />Cetak atau simpan PDF</Button>;
}
