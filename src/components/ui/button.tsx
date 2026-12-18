import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-ribbon text-white hover:bg-ribbon-dark",
        outline: "border border-line bg-paper hover:bg-fog",
        ghost: "hover:bg-fog",
        danger: "bg-fail text-white hover:bg-[#9c1f17]",
        link: "text-ink underline underline-offset-4 hover:decoration-2",
      },
      size: { default: "h-11 px-5 text-base", sm: "h-9 px-3.5 text-sm", lg: "h-13 px-6 text-lg", inline: "" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({ className, variant, size, asChild, ...props }: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : "button";
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
