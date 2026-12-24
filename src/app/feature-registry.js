import { todayFeature } from '../features/today/index.js';
import { workoutFeature } from '../features/workout/index.js';
import { recordsFeature } from '../features/records/index.js';
const coachUrl = new URL('../features/coach/index.js', import.meta.url);
const registryVersion = new URL(import.meta.url).searchParams.get('v');
if (registryVersion !== null && /^\d+$/.test(registryVersion)) coachUrl.searchParams.set('v', registryVersion);
const { coachFeature } = await import(coachUrl.href);
import { profileFeature } from '../features/profile/index.js';

const features = [todayFeature, workoutFeature, recordsFeature, coachFeature, profileFeature];

export const featureRegistry = new Map(features.map((feature) => [feature.id, feature]));

export function getFeature(id) {
    return featureRegistry.get(id) || featureRegistry.get('today');
}

