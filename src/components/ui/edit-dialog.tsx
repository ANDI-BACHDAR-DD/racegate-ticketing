"use client";

import { LoaderCircle, Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { useState, useTransition, type ComponentProps, type ReactNode } from "react";
import type { Result } from "@/lib/action";
import { Button } from "./button";
import { FormMessage } from "./field";

export type Failure = Extract<Result<unknown>, { ok: false }>;

/**
 * A dialog that owns the save: it runs the action, keeps the dialog open with the errors when the server says no,
 * and refreshes the page data when it says yes.
 */
export function EditDialog({ title, trigger, onSave, onOpen, children, failure, setFailure }: {
  title: string;
  trigger: ReactNode;
  onSave: () => Promise<Result<unknown>>;
  onOpen?: () => void;
  children: ReactNode;
  failure: Failure | null;
  setFailure: (f: Failure | null) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const result = await onSave();
    if (result.ok) { setFailure(null); setOpen(false); router.refresh(); } else setFailure(result);
  });
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { setOpen(next); if (next) onOpen?.(); else setFailure(null); }}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg bg-paper p-6">
          <Dialog.Title className="font-bib text-3xl font-bold">{title}</Dialog.Title>
          <Dialog.Description className="sr-only">Isi data lalu simpan.</Dialog.Description>
          <form className="mt-5 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (!pending) save(); }}>
            {children}
            {failure && (!failure.fields || failure.code !== "INVALID_INPUT") && <FormMessage>{failure.message}</FormMessage>}
            <div className="flex justify-end gap-3 pt-2">
              <Dialog.Close asChild><Button type="button" variant="outline">Batal</Button></Dialog.Close>
              <Button type="submit" disabled={pending}>{pending && <LoaderCircle className="animate-spin" aria-hidden />}Simpan</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Dialog.Trigger (asChild) hands its click handler, ref and aria props to these, so they must pass them on.
export const AddButton = ({ label, ...props }: ComponentProps<typeof Button> & { label: string }) => <Button size="sm" variant="outline" {...props}><Plus aria-hidden />{label}</Button>;
export const EditButton = ({ label, ...props }: ComponentProps<typeof Button> & { label: string }) => <Button size="sm" variant="ghost" aria-label={label} {...props}><Pencil aria-hidden />Ubah</Button>;
