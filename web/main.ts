// Entry point. The same bundle runs as the page and as its simulation worker: one file to serve, no second build.
import { startPage } from './app';
import { startWorker } from './worker';

if (typeof document === 'undefined') startWorker();
else startPage((document.currentScript as HTMLScriptElement).src);
