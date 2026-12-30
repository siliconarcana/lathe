import type { SVGProps } from "react";

import { LATHE_WORDMARK_PATH } from "./latheWordmarkPath";

export function LatheWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="15.5309 37 94.3941 56.96" xmlns="http://www.w3.org/2000/svg">
      <path d={LATHE_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}
