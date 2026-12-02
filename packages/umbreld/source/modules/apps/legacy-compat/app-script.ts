import {fileURLToPath} from 'node:url'
import {dirname, join} from 'node:path'

import {$} from 'execa'
import fse from 'fs-extra'

import {isAndroidTermuxCompose} from '../../../platforms/android-termux.ts'
import type Umbreld from '../../../index.ts'

export default async function appScript(
	umbreld: Umbreld,
	command: string,
	arg: string,
	inheritStdio: boolean = true,
	{
		maxOutputBytes,
		dataRoots = {[arg]: `${umbreld.dataDirectory}/app-data/${arg}/data`},
	}: {maxOutputBytes?: number; dataRoots?: Record<string, string>} = {},
) {
	// Prevent breaking test output
	if (process.env.TEST === 'true') inheritStdio = false

	const currentFilename = fileURLToPath(import.meta.url)
	const currentDirname = dirname(currentFilename)
	const scriptPath = join(currentDirname, 'app-script')
	// The shared QEMU guest can only read files exported through the dedicated
	// Umbrel data share. Copy the stock Compose fragments there instead of
	// exposing the whole Umbreld installation or the Termux home to the guest.
	let dockerFragmentsDir = currentDirname
	if (isAndroidTermuxCompose) {
		dockerFragmentsDir = join(umbreld.dataDirectory, '.umbrel-runtime', 'docker-fragments')
		await fse.ensureDir(dockerFragmentsDir)
		for (const filename of ['docker-compose.app_gateway.yml', 'docker-compose.tor.yml', 'docker-compose.common.yml', 'tor-entrypoint.sh']) {
			await fse.copyFile(join(currentDirname, filename), join(dockerFragmentsDir, filename))
		}
	}
	// Allow repo to be unset, needed if the repo hasn't been pulled yet after a mmigration
	// or a 3rd party app had it's repo uninstalled.
	let SCRIPT_APP_REPO_DIR = ''
	try {
		SCRIPT_APP_REPO_DIR = await umbreld.appStore.getAppTemplateFilePath(arg)
	} catch {}
	const torEnabled = await umbreld.store.get('torEnabled')
	const runScript = $({
		stdio: inheritStdio ? 'inherit' : 'pipe',
		env: {
			SCRIPT_UMBREL_ROOT: umbreld.dataDirectory,
			UMBREL_DATA_DIR: umbreld.dataDirectory,
			SCRIPT_DOCKER_FRAGMENTS: dockerFragmentsDir,
			SCRIPT_APP_REPO_DIR,
			SCRIPT_APP_DATA_ROOTS: JSON.stringify(dataRoots),
			BITCOIN_NETWORK: 'mainnet', // Needed for legacy reasons otherwise the Bitcoin app fails to start
			TOR_PROXY_IP: '10.21.21.11',
			TOR_PROXY_PORT: '9050',
			TOR_PASSWORD: 'mLcLDdt5qqMxlq3wv8Din3UD44bTZHzRFhIktw38kWg=',
			TOR_HASHED_PASSWORD: '16:158FBE422B1A9D996073BE2B9EC38852C70CE12362CA016F8F6859C426',
			REMOTE_TOR_ACCESS: torEnabled ? 'true' : 'false',
		},
	})
	if (maxOutputBytes) return runScript`${scriptPath} ${command} ${arg} ${maxOutputBytes}`
	return runScript`${scriptPath} ${command} ${arg}`
}
