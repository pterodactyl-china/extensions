import './styles.css';
import { definePterodactylExtension } from '@pterodactyl/sdk';
import BatchInstallerLauncher from './BatchInstallerLauncher';

export default definePterodactylExtension({
    setup({ slots }) {
        slots.register('panel.extensions.before', BatchInstallerLauncher);
    },
});
