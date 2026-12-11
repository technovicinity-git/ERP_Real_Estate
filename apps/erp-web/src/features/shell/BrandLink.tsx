'use client';
// Client logo + name, linking home (14 §2 branding). The logo is decorative next to the
// visible name (alt=""); on phones the name is visually hidden but still names the link.
import Image from 'next/image';
import Link from 'next/link';

import { useShellData } from './use-shell-data';

export function BrandLink() {
  const { branding } = useShellData();
  return (
    <Link
      href="/"
      className="flex min-w-0 items-center gap-2 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {branding.logoUrl ? (
        <Image
          src={branding.logoUrl}
          alt=""
          width={28}
          height={28}
          priority
          unoptimized
          data-testid="brand-logo"
          className="size-7 shrink-0"
        />
      ) : null}
      <span className="sr-only text-base font-semibold whitespace-nowrap sm:not-sr-only">
        {branding.name}
      </span>
    </Link>
  );
}
