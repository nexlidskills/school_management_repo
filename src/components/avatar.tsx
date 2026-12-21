export function Avatar({ id, hasPhoto, initials, size = 36 }: { id: string; hasPhoto: boolean; initials: string; size?: number }) {
  return hasPhoto ? (
    // eslint-disable-next-line @next/next/no-img-element -- served by our own authenticated route
    <img src={`/students/${id}/photo`} alt="" width={size} height={size} className="flex-none rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="grid flex-none place-items-center rounded-full bg-soft text-xs font-bold text-muted" style={{ width: size, height: size }}>{initials}</span>
  );
}
