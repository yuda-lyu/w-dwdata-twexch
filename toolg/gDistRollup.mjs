import rollupFiles from 'w-package-tools/src/rollupFiles.mjs'


let fdSrc = './src'
let fdTar = './dist'


rollupFiles({
    fns: 'WDwdataTwexch.mjs',
    fdSrc,
    fdTar,
    // nameDistType: 'kebabCase',
    hookNameDist: () => {
        return 'w-dwdata-twexch'
    },
    globals: {
        'path': 'path',
        'fs': 'fs',
        'zlib': 'zlib',
        'crypto': 'crypto',
    },
    external: [
        'path',
        'fs',
        'zlib',
        'crypto',
    ],
})
