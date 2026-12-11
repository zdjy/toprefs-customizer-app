import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

/** 合并条件类名并解决 Tailwind 冲突（shadcn-vue 组件的标准工具函数）。 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
