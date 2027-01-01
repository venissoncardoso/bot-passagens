function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function hasMonitorReadyRoute(routes, today) {
  if (!Array.isArray(routes) || !isIsoDate(today)) return false;
  return routes.some(route => {
    if (!route || route.enabled === false) return false;
    const origins = route.origins?.length
      ? route.origins
      : route.originSelection?.length
        ? route.originSelection
        : (route.origin ? [route.origin] : []);
    const destinations = route.destinations?.length
      ? route.destinations
      : route.destinationSelection ?? [];
    return origins.some(Boolean) &&
      destinations.some(Boolean) &&
      isIsoDate(route.startDate) &&
      isIsoDate(route.endDate) &&
      route.startDate >= today &&
      route.endDate >= route.startDate &&
      route.endDate >= today;
  });
}
