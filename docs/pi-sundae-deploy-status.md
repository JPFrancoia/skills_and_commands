# Sundae deploy lock indicator

`pi-sundae-deploy-status` shows `🔒 Sundae deploy lock` in interactive Pi on Linux. It appears next to the other extension statuses in the sidebar Conversation section. Without the sidebar, it appears in Pi's footer.

A lock permits only one operation at a time. The extension reads the Linux list of active locks and the selected file's identity once per second. The badge stays hidden if no process holds the lock or the extension cannot read the data.

The extension does not take the lock, read file contents, or contact the cluster. The badge does not identify the operation or show that the cluster is ready.

## Try it

1. Set `PI_SUNDAE_DEPLOY_LOCK` to the full local path of the lock file in your shell.
2. From this repository root, run:

   ```bash
   pi -e "$PWD/extensions/pi-sundae-deploy-status"
   ```

To load the package in every Pi session, follow [Install an extension](local-resources.md#install-an-extension). Start Pi from an environment that sets `PI_SUNDAE_DEPLOY_LOCK`. Without this variable, the extension stays inactive.
