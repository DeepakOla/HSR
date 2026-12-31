// Never propagate free text, location coordinates, personal data or booking capabilities.
const fields = ['vehicle','cylinders','station','state','district','city','area','town','bookableOnly','corridor'] as const;
const stationPath = /^\/(?:stations|book)\/([\w-]+)\/$/;
export function carryJourney(source: URL, target: URL) {
  const market = /^\/(?:hi\/)?(?:(?:pricing|book|stations)\/(?:[\w-]+\/)?)?$/;
  if (target.origin !== source.origin || !market.test(source.pathname) || !market.test(target.pathname)) return;
  for (const field of fields) {
    if (target.searchParams.has(field)) continue;
    const value = (field === 'station' && stationPath.exec(source.pathname)?.[1]) || source.searchParams.get(field);
    if (!value || value.length > 75 || !/^[\p{L}\p{M}\p{N} _-]+$/u.test(value)) continue;
    if (field === 'station' && stationPath.test(target.pathname)) continue;
    target.searchParams.set(field,value);
  }
}
export function rememberFilters(params: URLSearchParams) {
  const current = new URL(location.href);
  for (const field of fields) {
    if (field === 'station' && !params.has(field)) continue;
    const value = params.get(field);
    if (value) current.searchParams.set(field,value);
    else current.searchParams.delete(field);
  }
  if (current.href !== location.href) history.replaceState(history.state,'',current);
}
