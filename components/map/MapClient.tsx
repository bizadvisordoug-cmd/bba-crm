'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { Crosshair, Filter, MapPin, Phone, Plus, User } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { GlassCard } from '@/components/ui/GlassCard'
import { Button } from '@/components/ui/Button'
import { StageBadge } from '@/components/ui/Badge'
import { getPOSSystems } from '@/lib/pos-systems'
import { LeadDrawer } from '@/components/crm/LeadDrawer'
import { LogVisitModal } from '@/components/crm/LogVisitModal'
import { QuickAddLeadModal, type DroppedPin } from '@/components/map/QuickAddLeadModal'
import { getCurrentPosition, PositionError } from '@/lib/visits'
import type { Lead } from '@/types'

const SOURCE_ID     = 'leads-source'
const LAYER_CIRCLES = 'leads-circles'
const LAYER_LABELS  = 'leads-labels'

// GeoJSON properties must be flat — store only what the layer paint/click needs
function toGeoJSON(leads: any[]) {
  return {
    type: 'FeatureCollection' as const,
    features: leads
      .filter(l => l.lat && l.lng)
      .map(l => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [l.lng, l.lat] as [number, number],
        },
        properties: {
          id:     l.id,
          status: l.status,
          label:  (l.business?.business_name || (l.business_name as string) || '?').charAt(0).toUpperCase(),
        },
      })),
  }
}

interface MapClientProps {
  leads: any[]
  reps: any[]
  isAdmin: boolean
  canDeleteLeads: boolean
  currentUserId: string
}

export function MapClient({ leads, reps, isAdmin, canDeleteLeads, currentUserId }: MapClientProps) {
  const mapContainer  = useRef<HTMLDivElement>(null)
  const map           = useRef<mapboxgl.Map | null>(null)
  const [mapLoaded, setMapLoaded] = useState(false)

  const [localLeads, setLocalLeads] = useState<any[]>(leads)
  // Ref so Mapbox event handlers always see the current list without stale closures
  const localLeadsRef = useRef<any[]>(leads)
  useEffect(() => { localLeadsRef.current = localLeads }, [localLeads])

  const [filterRep,    setFilterRep]    = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [filterPOS,    setFilterPOS]    = useState('')
  const [posSystems,   setPosSystems]   = useState<string[]>([])
  const [selectedLead, setSelectedLead] = useState<any | null>(null)
  const [drawerOpen,   setDrawerOpen]   = useState(false)
  const [showFilters,  setShowFilters]  = useState(false)
  const [geoError,     setGeoError]     = useState<string | null>(null)
  const [loggingVisit, setLoggingVisit] = useState(false)

  // ── Dropping a pin to create a lead ──────────────────────────────────────
  const [pin,          setPin]          = useState<DroppedPin | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [acquiring,    setAcquiring]    = useState(false)
  const [placing,      setPlacing]      = useState(false)
  // Mapbox handlers are registered once, so they read the flag through a ref
  // rather than closing over a value that was current at map-load time.
  const placingRef = useRef(false)
  useEffect(() => { placingRef.current = placing }, [placing])

  // The allowed POS list is per user, so it is fetched rather than imported
  useEffect(() => { getPOSSystems().then(setPosSystems) }, [])
  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN

  const filtered = useMemo(() => localLeads.filter(l => {
    if (filterRep    && l.assigned_rep_id !== filterRep)    return false
    if (filterStatus && l.status          !== filterStatus) return false
    if (filterPOS    && l.pos_system      !== filterPOS)    return false
    return true
  }), [localLeads, filterRep, filterStatus, filterPOS])

  // ── Map initialisation ──────────────────────────────────────────────────
  useEffect(() => {
    if (!mapContainer.current || !mapboxToken) return

    mapboxgl.accessToken = mapboxToken
    const m = new mapboxgl.Map({
      container: mapContainer.current,
      style: 'mapbox://styles/mapbox/dark-v11',
      // Force flat Mercator — GL JS v3 defaults to a 3D globe at low zoom, which
      // renders as just the atmosphere gradient (no visible land) on a narrow
      // mobile canvas. Mercator draws reliably at every viewport size.
      projection: 'mercator',
      center: [-98.5795, 39.8283],
      zoom: 4,
    })
    map.current = m
    m.addControl(new mapboxgl.NavigationControl(), 'top-right')

    // "Where am I" — the blue dot, its accuracy ring and the follow-as-you-move
    // behaviour all come from Mapbox. trackUserLocation keeps the dot updating
    // while a rep drives between accounts; showUserHeading adds the cone so the
    // direction you are facing is obvious on a phone.
    //
    // The browser only exposes geolocation over HTTPS (localhost excepted), and
    // Mapbox hides this button entirely where it is unavailable, so there is no
    // dead control to explain.
    const geolocate = new mapboxgl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 10_000 },
      trackUserLocation: true,
      showUserHeading: true,
      showAccuracyCircle: true,
    })
    m.addControl(geolocate, 'top-right')

    // Without this a denied or failed lookup just does nothing visible: the
    // button returns to its resting state and the user is left tapping it.
    geolocate.on('error', (err: GeolocationPositionError) => {
      setGeoError(
        err?.code === 1
          ? 'Location is blocked for this site. Allow it in your browser settings, then tap the locate button again.'
          : err?.code === 3
            ? 'Timed out finding your location. Try again somewhere with a clearer view of the sky.'
            : 'Could not determine your location.'
      )
    })
    geolocate.on('geolocate', () => setGeoError(null))

    m.on('load', () => {
      // Source — seeded with the leads available at load time
      m.addSource(SOURCE_ID, {
        type: 'geojson',
        data: toGeoJSON(localLeadsRef.current),
      })

      // Soft glow ring behind each circle
      m.addLayer({
        id: 'leads-glow',
        type: 'circle',
        source: SOURCE_ID,
        paint: {
          'circle-radius': 20,
          'circle-blur': 1,
          'circle-opacity': 0.18,
          'circle-color': [
            'match', ['get', 'status'],
            'Active Client',   '#10b981',
            'Previous Client', '#a855f7',
            'Inactive',        '#6b7280',
            /* Prospect */     '#3b82f6',
          ],
        },
      })

      // Main pin circle
      m.addLayer({
        id: LAYER_CIRCLES,
        type: 'circle',
        source: SOURCE_ID,
        paint: {
          'circle-radius': 14,
          'circle-color': [
            'match', ['get', 'status'],
            'Active Client',   '#10b981',
            'Previous Client', '#a855f7',
            'Inactive',        '#6b7280',
            /* Prospect */     '#3b82f6',
          ],
          'circle-stroke-width': 2,
          'circle-stroke-color': 'rgba(255,255,255,0.3)',
        },
      })

      // First-letter label on top
      m.addLayer({
        id: LAYER_LABELS,
        type: 'symbol',
        source: SOURCE_ID,
        layout: {
          'text-field': ['get', 'label'],
          'text-size': 10,
          'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff' },
      })

      // ── Click handler — Mapbox layer event, zero camera side-effects ──
      m.on('click', LAYER_CIRCLES, (e) => {
        // While placing, a tap anywhere means "put the pin here" — including a
        // tap that happens to land on an existing lead's circle.
        if (placingRef.current) return
        const id = e.features?.[0]?.properties?.id
        if (!id) return
        const lead = localLeadsRef.current.find((l: any) => l.id === id)
        if (lead) {
          setSelectedLead(lead)
          setDrawerOpen(false)
        }
      })

      // Place-a-pin mode — registered after the layer handler above, which
      // bows out while placing, so exactly one of the two ever acts on a tap.
      m.on('click', (e) => {
        if (!placingRef.current) return
        setPlacing(false)
        setPin({ lat: e.lngLat.lat, lng: e.lngLat.lng, source: 'tap' })
        setQuickAddOpen(true)
      })

      // Pointer cursor while hovering a pin — but the crosshair wins while
      // placing, since every point on the canvas is a target then.
      m.on('mouseenter', LAYER_CIRCLES, () => {
        if (!placingRef.current) m.getCanvas().style.cursor = 'pointer'
      })
      m.on('mouseleave', LAYER_CIRCLES, () => {
        if (!placingRef.current) m.getCanvas().style.cursor = ''
      })

      // Recompute canvas size — the flex container often finishes laying out
      // after Mapbox reads its dimensions, which leaves a blank map on mobile.
      m.resize()

      setMapLoaded(true)
    })

    // Keep the canvas correctly sized when the viewport/orientation changes
    const handleResize = () => m.resize()
    window.addEventListener('resize', handleResize)

    // The flex container frequently settles its height *after* Mapbox first
    // measures it on mobile — observe the container and resize on any change so
    // the canvas always matches its rendered box.
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(mapContainer.current)

    return () => {
      window.removeEventListener('resize', handleResize)
      ro.disconnect()
      m.remove()
    }
  }, [mapboxToken])

  // Crosshair over the whole canvas while placing, so it is obvious the next
  // tap goes somewhere rather than opening something.
  useEffect(() => {
    if (!mapLoaded || !map.current) return
    map.current.getCanvas().style.cursor = placing ? 'crosshair' : ''
  }, [placing, mapLoaded])

  // "Lead here" — a lead at the rep's own position, which is the common case:
  // they are standing in the doorway.
  const addLeadAtMyLocation = async () => {
    setAcquiring(true)
    setGeoError(null)
    setPlacing(false)
    try {
      const fix = await getCurrentPosition()
      setPin({ lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, source: 'gps' })
      setQuickAddOpen(true)
      map.current?.flyTo({ center: [fix.lng, fix.lat], zoom: Math.max(map.current.getZoom(), 16) })
    } catch (err) {
      setGeoError(err instanceof PositionError ? err.message : 'Could not determine your location.')
    } finally {
      setAcquiring(false)
    }
  }

  const handleLeadCreated = (lead: Lead) => {
    setLocalLeads(prev => [...prev, lead])
    setSelectedLead(lead)
    setPin(null)
    if (lead.lat != null && lead.lng != null) {
      map.current?.flyTo({
        center: [Number(lead.lng), Number(lead.lat)],
        zoom: Math.max(map.current.getZoom(), 16),
      })
    }
  }

  // ── Keep GeoJSON source in sync with active filters ─────────────────────
  useEffect(() => {
    if (!mapLoaded || !map.current) return
    ;(map.current.getSource(SOURCE_ID) as mapboxgl.GeoJSONSource | undefined)
      ?.setData(toGeoJSON(filtered))
  }, [filtered, mapLoaded])

  // ── No token fallback ────────────────────────────────────────────────────
  if (!mapboxToken) {
    return (
      <div>
        <PageHeader title="Customer Map" />
        <GlassCard className="text-center py-20">
          <MapPin size={48} className="mx-auto mb-4 opacity-30 text-purple-400" />
          <p className="text-white font-semibold mb-2">Mapbox Token Required</p>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Add <code className="bg-white/10 px-1.5 py-0.5 rounded text-purple-300">NEXT_PUBLIC_MAPBOX_TOKEN</code> to your environment variables to enable the customer map.
          </p>
        </GlassCard>
      </div>
    )
  }

  return (
    <>
      <div>
        <PageHeader
          title="Customer Map"
          subtitle={`${filtered.length} locations`}
          actions={
            <>
              <Button
                variant="primary"
                icon={<Crosshair size={14} />}
                loading={acquiring}
                onClick={addLeadAtMyLocation}
              >
                Lead here
              </Button>
              <Button
                variant={placing ? 'primary' : 'secondary'}
                icon={<Plus size={14} />}
                onClick={() => { setPlacing(p => !p); setSelectedLead(null) }}
              >
                {placing ? 'Cancel' : 'Place pin'}
              </Button>
              <Button
                variant="secondary"
                icon={<Filter size={14} />}
                onClick={() => setShowFilters(!showFilters)}
              >
                Filters
              </Button>
            </>
          }
        />

        <div className="flex flex-col lg:flex-row gap-4" style={{ minHeight: 'calc(100vh - 180px)' }}>
          {/* Filters sidebar — full-width on mobile, side column on desktop */}
          {showFilters && (
            <motion.div
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              className="w-full lg:w-56 lg:flex-shrink-0 space-y-3"
            >
              <GlassCard animate={false} className="p-4 space-y-3">
                <h3 className="text-xs font-semibold text-white uppercase tracking-wider">Filters</h3>
                {isAdmin && (
                  <div className="flex flex-col gap-1">
                    <label className="text-xs" style={{ color: 'var(--text-muted)' }}>Rep</label>
                    <select
                      value={filterRep}
                      onChange={e => setFilterRep(e.target.value)}
                      style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                    >
                      <option value="">All</option>
                      {reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <label className="text-xs" style={{ color: 'var(--text-muted)' }}>Status</label>
                  <select
                    value={filterStatus}
                    onChange={e => setFilterStatus(e.target.value)}
                    style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                  >
                    <option value="">All</option>
                    <option value="Prospect">Prospect</option>
                    <option value="Active Client">Active Client</option>
                    <option value="Previous Client">Previous Client</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs" style={{ color: 'var(--text-muted)' }}>Suggested POS</label>
                  <select
                    value={filterPOS}
                    onChange={e => setFilterPOS(e.target.value)}
                    style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                  >
                    <option value="">All</option>
                    {posSystems.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </GlassCard>

              {/* Legend */}
              <GlassCard animate={false} className="p-4">
                <h3 className="text-xs font-semibold text-white uppercase tracking-wider mb-3">Legend</h3>
                <div className="space-y-2">
                  {([
                    { label: 'Prospect',      color: '#3b82f6' },
                    { label: 'Active Client',   color: '#10b981' },
                    { label: 'Previous Client', color: '#a855f7' },
                    { label: 'Inactive',        color: '#6b7280' },
                  ] as const).map(({ label, color }) => (
                    <div key={label} className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded-full" style={{ background: color }} />
                      <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>{label}</span>
                    </div>
                  ))}
                </div>
              </GlassCard>
            </motion.div>
          )}

          {/* Map canvas — takes up remaining space */}
          <div className="flex-1 relative rounded-2xl overflow-hidden border border-white/[0.08] min-h-[65vh] lg:min-h-0">
            {/* Inline position:absolute is required — mapbox-gl.css sets
                `.mapboxgl-map { position: relative }` which loads after Tailwind
                and overrides the `absolute` class once Mapbox attaches, collapsing
                the element to height 0 (blank map). Inline style beats the sheet. */}
            <div ref={mapContainer} className="absolute inset-0" style={{ position: 'absolute', inset: 0 }} />

            {/* Notices — stacked so a geolocation error and the placing prompt
                cannot land on top of each other, and clear of the controls
                top-right. */}
            <div className="absolute top-4 left-4 right-16 sm:right-auto sm:max-w-[320px] z-10 space-y-2">
              {placing && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="rounded-xl p-3 flex items-start gap-2"
                  style={{
                    background: 'rgba(10,13,24,0.92)',
                    border: '1px solid rgba(124,58,237,0.45)',
                    backdropFilter: 'blur(20px)',
                  }}
                >
                  <Plus size={14} className="text-purple-400 flex-shrink-0 mt-0.5" />
                  <span className="text-xs leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    Tap the map where the business is.
                  </span>
                  <button
                    onClick={() => setPlacing(false)}
                    className="ml-auto flex-shrink-0 w-5 h-5 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors text-[var(--text-muted)] hover:text-white text-xs"
                    aria-label="Cancel placing a pin"
                  >✕</button>
                </motion.div>
              )}

              {geoError && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="rounded-xl p-3 flex items-start gap-2"
                  style={{
                    background: 'rgba(10,13,24,0.92)',
                    border: '1px solid rgba(239,68,68,0.35)',
                    backdropFilter: 'blur(20px)',
                  }}
                >
                  <MapPin size={14} className="text-red-400 flex-shrink-0 mt-0.5" />
                  <span className="text-xs leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {geoError}
                  </span>
                  <button
                    onClick={() => setGeoError(null)}
                    className="ml-auto flex-shrink-0 w-5 h-5 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors text-[var(--text-muted)] hover:text-white text-xs"
                    aria-label="Dismiss"
                  >✕</button>
                </motion.div>
              )}
            </div>

            {/* React popup overlay — styled to match the glass design system */}
            {selectedLead && (
              <motion.div
                key={selectedLead.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute bottom-4 left-4 rounded-2xl p-4 min-w-[260px] max-w-[300px] z-10"
                style={{
                  background: 'rgba(10,13,24,0.92)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  backdropFilter: 'blur(20px)',
                }}
              >
                <button
                  onClick={() => setSelectedLead(null)}
                  className="absolute top-3 right-3 w-5 h-5 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors text-[var(--text-muted)] hover:text-white text-xs"
                >✕</button>

                <div className="font-bold text-white text-base leading-tight mb-0.5 pr-6">
                  {selectedLead.business_name}
                </div>
                <div className="text-xs mb-3" style={{ color: 'var(--text-secondary)' }}>
                  {selectedLead.owner_name}
                </div>

                <div className="mb-3">
                  <StageBadge stage={selectedLead.pipeline_stage} />
                </div>

                {selectedLead.assigned_rep && (
                  <div className="flex items-center gap-1.5 text-xs mb-2" style={{ color: 'var(--text-secondary)' }}>
                    <User size={11} className="text-[var(--text-muted)]" />
                    {selectedLead.assigned_rep.name}
                  </div>
                )}

                {(selectedLead.owner_phone || selectedLead.business_phone) && (
                  <a
                    href={`tel:${selectedLead.owner_phone || selectedLead.business_phone}`}
                    className="flex items-center gap-1.5 text-xs mb-4 hover:text-purple-400 transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Phone size={11} className="text-[var(--text-muted)]" />
                    {selectedLead.owner_phone || selectedLead.business_phone}
                  </a>
                )}

                <div className="flex gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    className="flex-1"
                    icon={<Crosshair size={13} />}
                    onClick={() => setLoggingVisit(true)}
                  >
                    Log visit
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1"
                    onClick={() => setDrawerOpen(true)}
                  >
                    View
                  </Button>
                </div>
              </motion.div>
            )}
          </div>
        </div>
      </div>

      <QuickAddLeadModal
        open={quickAddOpen}
        onClose={() => { setQuickAddOpen(false); setPin(null) }}
        pin={pin}
        reps={reps}
        isAdmin={isAdmin}
        currentUserId={currentUserId}
        onCreate={handleLeadCreated}
      />

      {selectedLead && (
        <LogVisitModal
          open={loggingVisit}
          onClose={() => setLoggingVisit(false)}
          leadId={selectedLead.id}
          leadName={selectedLead.business?.business_name || selectedLead.business_name || 'this lead'}
          currentUserId={currentUserId}
        />
      )}

      {selectedLead && (
        <LeadDrawer
          lead={selectedLead}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onUpdate={(updated) => {
            setLocalLeads(prev => prev.map(l => l.id === updated.id ? updated : l))
            setSelectedLead(updated)
          }}
          onDelete={(id) => {
            setLocalLeads(prev => prev.filter(l => l.id !== id))
            setSelectedLead(null)
            setDrawerOpen(false)
          }}
          reps={reps}
          isAdmin={isAdmin}
          canDeleteLeads={canDeleteLeads}
          currentUserId={currentUserId}
        />
      )}
    </>
  )
}
