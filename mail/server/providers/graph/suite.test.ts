import { providerSuite } from '../../../test/provider-suite.ts';
import { world } from './test/world.ts';

providerSuite('Microsoft over Graph', world);
providerSuite('a personal account at Microsoft', () => world({ personal: true, archive: false }));
