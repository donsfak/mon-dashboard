// Each test starts on an empty page (Testing Library only cleans up by itself with Vitest's globals)
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => { cleanup(); });
