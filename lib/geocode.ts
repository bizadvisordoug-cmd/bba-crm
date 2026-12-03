interface AddressParts {
  address?: string
  city?: string
  state?: string
  zip?: string
}

export async function geocodeAddress(parts: AddressParts): Promise<{ lat: number; lng: number } | null> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN
  if (!token) return null

  const query = [parts.address, parts.city, parts.state, parts.zip].filter(Boolean).join(', ')
  if (!query) return null

  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?access_token=${token}&country=US&limit=1`
  const res = await fetch(url)
  if (!res.ok) return null

  const json = await res.json()
  const feature = json.features?.[0]
  if (!feature) return null

  const [lng, lat] = feature.center as [number, number]
  return { lat, lng }
}

export interface ReverseGeocoded {
  address?: string
  city?: string
  state?: string
  zip?: string
  /** The whole thing on one line, as Mapbox phrased it. */
  label?: string
}

/**
 * Coordinates → a US street address, for prefilling a lead created by standing
 * in front of the business.
 *
 * Returns an empty object rather than null when the lookup works but Mapbox has
 * nothing there: a dropped pin is still a valid lead, it just has no address to
 * offer, and callers should not have to tell "failed" from "nothing to fill in".
 */
export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocoded> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN
  if (!token) return {}

  // types=address returns the street-level feature; its context carries the
  // place/region/postcode parts, which is cheaper than three separate lookups.
  const url =
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json` +
    `?access_token=${token}&country=US&types=address&limit=1`

  try {
    const res = await fetch(url)
    if (!res.ok) return {}

    const json = await res.json()
    const feature = json.features?.[0]
    if (!feature) return {}

    const context: { id: string; text: string; short_code?: string }[] = feature.context || []
    const part = (prefix: string) => context.find(c => c.id?.startsWith(prefix))

    const houseNumber = feature.address ? `${feature.address} ` : ''
    const region = part('region')
    // short_code arrives as "US-WI"; the lead's state column holds "WI".
    const state = region?.short_code?.split('-')[1] || region?.text

    return {
      address: `${houseNumber}${feature.text || ''}`.trim() || undefined,
      city: part('place')?.text,
      state,
      zip: part('postcode')?.text,
      label: feature.place_name,
    }
  } catch {
    // Offline in a parking lot is the normal case, not an exception worth
    // surfacing — the form just opens without an address prefilled.
    return {}
  }
}
