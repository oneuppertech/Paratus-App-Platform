import type { Prisma } from "@/generated/prisma/client";
import { normalisePhone } from "@/domain/phone";

/** Directory search. BVN and NIN can be searched by their last four digits only. */
export function customerSearch(q?: string, status?: string): Prisma.CustomerWhereInput {
  const and: Prisma.CustomerWhereInput[] = [];
  if (status && ["ACTIVE", "ON_HOLD", "RESTRICTED", "CLOSED"].includes(status)) and.push({ accountStatus: status as never });
  for (const word of (q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const has = { contains: word, mode: "insensitive" as const };
    const phone = normalisePhone(word);
    and.push({ OR: [
      { firstName: has }, { middleName: has }, { lastName: has }, { reference: has }, { email: has },
      { applications: { some: { reference: has } } }, { loans: { some: { reference: has } } }, { employments: { some: { current: true, employerName: has } } },
      ...(phone ? [{ phone }] : []), ...(/^\d{4}$/.test(word) ? [{ bvnLast4: word }, { ninLast4: word }] : []),
    ] });
  }
  return and.length ? { AND: and } : {};
}
