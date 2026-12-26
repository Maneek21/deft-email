import { test } from '@playwright/test';
import { screens } from '../screens.ts';

test('screens on a phone', ({ browser }) => screens(browser, '8-screens-on-a-phone', 'The main screens at 390 by 844, with a finger', true));
