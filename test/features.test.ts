import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boundsOf,
  createRouteLineFeatureCollection,
  createStopsFeatureCollection,
  createVehicleFeatureCollection,
  escapeHtml,
  isValidLngLat,
  vehiclePopup,
} from '../lib/map/features.ts';
import type { BusRouteDetailsResponse } from '../lib/transport/types.ts';

const trip = (coordinates: [number, number][], stops: { stopId: number; name: string; lat: number; lng: number }[]) =>
  ({ tripId: 1, tripName: 'Ida', routeName: 'x', coordinates, stops, tzOffset: -3, price: '5.50' });

const route = {
  route: { routeId: 10, shortName: '0.110', longName: 'Rodoviária / UnB', color: '#449612', textColor: '#fff', price: 3.8, description: null },
  trips: [],
  directions: [
    { directionId: 0, tripId: 1, tripDetails: trip([[-15.79, -47.88], [-15.78, -47.87]], [{ stopId: 5, name: 'A', lat: -15.79, lng: -47.88 }]) },
    { directionId: 1, tripId: 2, tripDetails: trip([[-15.78, -47.87], [-15.79, -47.88], [-15.80, -47.89]], []) },
  ],
} as unknown as BusRouteDetailsResponse;

test('boundsOf gives the south-west and north-east corners', () => {
  assert.deepEqual(boundsOf([[-47.9, -15.8], [-48.1, -15.7], [-47.8, -16]]), [[-48.1, -16], [-47.8, -15.7]]);
});

test('isValidLngLat validates geographic bounds and rejects Null Island (0, 0)', () => {
  assert.equal(isValidLngLat(-15.79, -47.88), true);
  assert.equal(isValidLngLat(90, 180), true);
  assert.equal(isValidLngLat(-90, -180), true);
  assert.equal(isValidLngLat(0, -47.88), true);
  assert.equal(isValidLngLat(-15.79, 0), true);

  assert.equal(isValidLngLat(0, 0), false);
  assert.equal(isValidLngLat(Number.NaN, -47.88), false);
  assert.equal(isValidLngLat(-15.79, Number.POSITIVE_INFINITY), false);
  assert.equal(isValidLngLat(91, -47.88), false);
  assert.equal(isValidLngLat(-91, -47.88), false);
  assert.equal(isValidLngLat(-15.79, 181), false);
  assert.equal(isValidLngLat(-15.79, -181), false);
});

test('route lines follow the chosen direction, swap to [lng, lat], and filter invalid coordinates', () => {
  const ida = createRouteLineFeatureCollection({ '0.110': route }, { '0.110': 0 }, {});
  assert.equal(ida.features.length, 1);
  assert.deepEqual(ida.features[0].geometry.coordinates[0], [-47.88, -15.79]);
  assert.equal(ida.features[0].properties?.color, '#449612');
  const volta = createRouteLineFeatureCollection({ '0.110': route }, { '0.110': 1 }, { 10: true });
  assert.equal(volta.features[0].geometry.coordinates.length, 3);
  assert.equal(volta.features[0].properties?.isStale, true);

  const dirtyRoute = {
    ...route,
    directions: [
      {
        directionId: 0,
        tripId: 1,
        tripDetails: trip(
          [[0, 0], [Number.NaN, -47.88], [-15.79, -47.88], [95, -47.88], [-15.78, -47.87]],
          [],
        ),
      },
    ],
  } as unknown as BusRouteDetailsResponse;
  const cleaned = createRouteLineFeatureCollection({ '0.110': dirtyRoute }, { '0.110': 0 }, {});
  assert.deepEqual(cleaned.features[0].geometry.coordinates, [[-47.88, -15.79], [-47.87, -15.78]]);
});

test('stops carry their line and name and filter out NaN, out-of-range, and (0, 0)', () => {
  const stops = createStopsFeatureCollection({ '0.110': route }, {});
  assert.equal(stops.features.length, 1);
  assert.equal(stops.features[0].properties?.name, 'A');
  assert.equal(stops.features[0].properties?.lineShortName, '0.110');

  const routeWithBadStops = {
    ...route,
    directions: [
      {
        directionId: 0,
        tripId: 1,
        tripDetails: trip(
          [[-15.79, -47.88], [-15.78, -47.87]],
          [
            { stopId: 1, name: 'NaN Stop', lat: Number.NaN, lng: -47.88 },
            { stopId: 2, name: 'Valid Start', lat: -15.79, lng: -47.88 },
            { stopId: 3, name: 'Null Island', lat: 0, lng: 0 },
            { stopId: 4, name: 'Out of Bounds', lat: -99, lng: -47.87 },
            { stopId: 5, name: 'Valid End', lat: -15.78, lng: -47.87 },
          ],
        ),
      },
    ],
  } as unknown as BusRouteDetailsResponse;

  const filtered = createStopsFeatureCollection({ '0.110': routeWithBadStops }, { '0.110': 0 });
  assert.equal(filtered.features.length, 2);
  assert.deepEqual(filtered.features.map((f) => f.properties?.stopId), [2, 5]);
  assert.equal(filtered.features[0].properties?.isEdge, true);
  assert.equal(filtered.features[1].properties?.isEdge, true);
});

test('vehicles filter invalid coordinates and sanitize NaN heading and delay', () => {
  const now = Date.parse('2026-11-14T12:00:00Z');
  const vehicles = [
    { vehicleId: '1', lat: -15.79, lng: -47.88, heading: 90, observedAt: '2026-11-14T11:59:40Z', lineShortName: '0.110' },
    { vehicleId: '2', lat: Number.NaN, lng: -47.88, lineShortName: '0.110' },
    { vehicleId: '3', lat: 0, lng: 0, lineShortName: '0.110' },
    { vehicleId: '4', lat: -15.78, lng: -47.87, heading: Number.NaN, delayMinutes: Number.NaN, observedAt: '2026-11-14T11:59:40Z', lineShortName: '0.110' },
  ];
  const collection = createVehicleFeatureCollection(vehicles as never, { '0.110': route }, now);
  assert.equal(collection.features.length, 2);
  assert.equal(collection.features[0].properties?.color, '#449612');
  assert.equal(collection.features[0].properties?.quality, 'fresh');
  assert.equal(collection.features[1].properties?.vehicleId, '4');
  assert.equal(collection.features[1].properties?.heading, 0);
  assert.equal(collection.features[1].properties?.delayKnown, false);
  assert.equal(collection.features[1].properties?.delayMinutes, 0);
});

test('popup escapes HTML and treats non-finite delay as unknown rather than on-time', () => {
  assert.equal(escapeHtml('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
  const html = vehiclePopup({ vehicleId: '<img onerror=1>', lat: 0, lng: 0, lineShortName: '0.110' } as never, Date.now());
  assert.ok(!html.includes('<img'));

  const nanDelayHtml = vehiclePopup(
    { vehicleId: '10', lat: -15.79, lng: -47.88, delayMinutes: Number.NaN, lineShortName: '0.110' } as never,
    Date.now(),
  );
  assert.ok(nanDelayHtml.includes('Atraso não informado'));
  assert.ok(!nanDelayHtml.includes('No horário informado'));

  const infDelayHtml = vehiclePopup(
    { vehicleId: '11', lat: -15.79, lng: -47.88, delayMinutes: Number.POSITIVE_INFINITY, lineShortName: '0.110' } as never,
    Date.now(),
  );
  assert.ok(infDelayHtml.includes('Atraso não informado'));

  const onTimeHtml = vehiclePopup(
    { vehicleId: '12', lat: -15.79, lng: -47.88, delayMinutes: 0, lineShortName: '0.110' } as never,
    Date.now(),
  );
  assert.ok(onTimeHtml.includes('No horário informado'));
});
