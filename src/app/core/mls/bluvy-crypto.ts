import { cryptoConfig } from 'bluvy-crypto';
import { environment } from '../../../environments/environment';

// Every MLS file imports the package through here, so the flag is set before any of it runs.
cryptoConfig.debug = !environment.production;

export * from 'bluvy-crypto';
