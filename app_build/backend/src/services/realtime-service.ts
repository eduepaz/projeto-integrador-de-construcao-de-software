import { runService } from './bootstrap.js';
import { realtimeBridge } from './components.js';

runService({ name: 'realtime-service', websocket: true, components: [realtimeBridge()] });
