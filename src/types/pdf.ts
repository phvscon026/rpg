export interface PdfBook {
  id: string;
  campaignId: string;
  title: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  blobId: string;
  fileUrl?: string;
  filePath?: string;
  lastPage: number;
  addedAt: number;
}

export interface PdfBookmark {
  id: string;
  bookId: string;
  campaignId: string;
  label: string;
  page: number;
  createdAt: number;
}
