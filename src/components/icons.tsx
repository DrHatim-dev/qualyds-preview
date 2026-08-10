import type { SVGProps } from "react";

export function CrestIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 16 22"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 0H0v13.5368c0 2.4827.9471 4.2395 2.404 5.5437 1.4365 1.2861 3.3585 2.1235 5.3113 2.8109L7.9831 22l.3155-.1046c1.9568-.6879 3.8768-1.5264 5.3089-2.8153 1.4494-1.3048 2.3885-3.0616 2.3885-5.5433v-3.3745H8.8189V2.1507H7.2075v8.0116H3.036l-.002.7873h11.3491v3.0752c0 1.7869-.5799 3.4791-1.597 4.5039-.9526.9609-2.3021 1.6967-3.9677 2.3536v-8.5512H7.207v8.5512c-1.6651-.6569-3.0152-1.3927-3.9677-2.3536-1.0167-1.0253-1.5965-2.7175-1.5965-4.5039V.7685H16V0Z"
      />
    </svg>
  );
}

export function PlayIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="m3.5 2 5 4-5 4V2Z" fill="currentColor" />
    </svg>
  );
}
