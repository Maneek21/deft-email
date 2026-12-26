import { test } from '@playwright/test';
import { screens } from '../screens.ts';

test('screens on a desk', ({ browser }) => screens(browser, '7-screens-on-a-desk', 'The main screens at 1440 by 960', false));
