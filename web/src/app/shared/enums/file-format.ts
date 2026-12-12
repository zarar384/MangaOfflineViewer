export enum FileFormat {
    ZIP = 'zip',
    CBZ = 'cbz',
    MHTML = 'mhtml'
}

export const FILE_FORMAT_OPTIONS: { value: FileFormat; label: string }[] =
    Object.values(FileFormat).map(format => ({
        value: format,
        label: format.toUpperCase()
    }));