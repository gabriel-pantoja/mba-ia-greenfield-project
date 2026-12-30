export class InvalidUploadPartsError extends Error {
  constructor() {
    super('Storage rejected the list of uploaded parts');
    this.name = 'InvalidUploadPartsError';
  }
}

export class UploadNotFoundError extends Error {
  constructor() {
    super('Multipart upload not found');
    this.name = 'UploadNotFoundError';
  }
}
