/** Shared catalog access for the explorer; backup uploads deliberately keep their direct Azure path. */
import {
  canListCloudFiles, downloadAzureBlob, listAzureBlobs, readCloudConnection,
  restoreCloudConnection, signedBlobUrl, type AzureBlobConnection, type DownloadOptions, type ListOptions,
} from '../storage/cloudStorage';
import {
  downloadLibraryFile, listLibrary, readLibraryConnection, restoreLibraryConnection, type LibraryConnection,
} from '../storage/cloudLibrary';

export type CloudConnection = AzureBlobConnection | LibraryConnection;
export const readBrowseConnection = (): CloudConnection | null => readLibraryConnection() ?? readCloudConnection();
export const restoreBrowseConnection = async (): Promise<CloudConnection | null> =>
  await restoreLibraryConnection() ?? await restoreCloudConnection();
export const connectionLabel = (connection: CloudConnection | null): string => !connection ? ''
  : connection.provider === 'streamstudio-library' ? new URL(connection.serviceAddress).host : `${connection.account}/${connection.container}`;
export const canBrowse = (connection: CloudConnection) => connection.provider === 'streamstudio-library' || canListCloudFiles(connection);
export const listCloudFiles = (connection: CloudConnection, options?: ListOptions) =>
  connection.provider === 'streamstudio-library' ? listLibrary(connection, options) : listAzureBlobs(connection, options);
export const downloadCloudFile = (connection: CloudConnection, path: string, options?: DownloadOptions) =>
  connection.provider === 'streamstudio-library' ? downloadLibraryFile(connection, path, options) : downloadAzureBlob(connection, path, options);
export const signedCloudUrl = (connection: CloudConnection, path: string) =>
  connection.provider === 'streamstudio-library' ? null : signedBlobUrl(connection, path);
