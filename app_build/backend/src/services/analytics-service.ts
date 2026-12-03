import { runService } from './bootstrap.js';
import { createAnalyticsRouter } from '../interfaces/http/routes.js';
import { analyticsConsumer } from './components.js';

runService({ name: 'analytics-service', router: createAnalyticsRouter(), components: [analyticsConsumer()] });
