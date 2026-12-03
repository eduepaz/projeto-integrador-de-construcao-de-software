import { runService } from './bootstrap.js';
import { createIamRouter } from '../interfaces/http/routes.js';

runService({ name: 'iam-service', router: createIamRouter() });
