import * as React from "react";
import { cn } from "@/lib/utils";

export function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-10 rounded-xl border border-line bg-bg/70 px-3 text-sm text-ink outline-none focus:border-lime/50",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
