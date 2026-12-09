<?php
declare(strict_types=1);
// Shared hosts may disable any of these; a disabled function is a fatal
// error in PHP 8, so each is called only when present.
if(function_exists('ini_set')){ini_set('display_errors','0');ini_set('memory_limit','256M');}
if(function_exists('set_time_limit'))set_time_limit(35);
if(function_exists('ignore_user_abort'))ignore_user_abort(true); // Always reap the runner, even after a browser disconnects.
require_once __DIR__.'/client-ip.php';
require_once __DIR__.'/request.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
// JSON is never a page: nothing in it may load, run or be framed.
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
function reply(int $status, array $body): never { http_response_code($status); echo json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE); exit; }
$rawUri = (string)($_SERVER['REQUEST_URI'] ?? '/');
$rawPath = explode('?', $rawUri, 2)[0];
$path = explode('#', $rawPath, 2)[0];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (str_contains($path, '..') || str_contains($path, '\\') || preg_match('/%(?:2e|2f|5c)/i', $rawPath)) {
    reply(400, ['error'=>'Invalid path.','code'=>'invalid_request']);
}
// Support subdirectory deployments (e.g. https://example.com/myapp/api/... rewritten to /myapp/api.php).
$scriptDir = rtrim(str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? ''))), '/');
if ($scriptDir !== '' && $scriptDir !== '.') {
    $encodedScriptDir = implode('/', array_map('rawurlencode', explode('/', $scriptDir)));
    $matchedPrefix = null;
    if ($path === $encodedScriptDir || str_starts_with($path, $encodedScriptDir . '/')) {
        $matchedPrefix = $encodedScriptDir;
    } elseif ($path === $scriptDir || str_starts_with($path, $scriptDir . '/')) {
        $matchedPrefix = $scriptDir;
    } else {
        reply(404, ['error'=>'Not found.','code'=>'not_found']);
    }
    $path = substr($path, strlen($matchedPrefix));
    if ($path === '') $path = '/';
}
if ($path === '' || str_starts_with($path, '//') || ($path !== '/api' && !str_starts_with($path, '/api/')) || strlen($path)>256) reply(404, ['error'=>'Not found.','code'=>'not_found']);
// What the routes, the app's .htaccess and its backend all read from here on: the path decoded
// once, as the Rust host reads it at ingress (softn_decode_path). Handed on as it came, an
// encoded letter (`/api/%61dmin`) passed a rule written for `/api/admin` that the app's own
// router, which decodes, then served.
$path = softn_decode_path($path);
if ($path === null || ($path !== '/api' && !str_starts_with($path, '/api/'))) reply(400, ['error'=>'Invalid path.','code'=>'invalid_request']);
$manifest=json_decode(@file_get_contents($backend.'/app/manifest.json')?:'null',true);
if(!is_array($manifest))reply(503,['error'=>'Application bundle is unavailable.']);
$isContainer=softn_is_container_manifest($manifest);
// Operator settings, read before any request data is believed: trustedProxies
// decides both who the client is and whether X-Forwarded-Proto names its scheme.
$operator=json_decode((string)@file_get_contents($backend.'/private/config.json'),true);
$trustedProxies=is_array($operator)?($operator['trustedProxies']??[]):[];
$remoteAddr=(string)($_SERVER['REMOTE_ADDR']??'');
// A browser page may call this API from this site itself, or from an origin
// listed in config.server.allowedOrigins. Authentication is the app's bearer
// session, never a cookie, so a request without Origin is not a CSRF vector.
$origin=$_SERVER['HTTP_ORIGIN']??null;
$ownOrigin=softn_own_origin($_SERVER,softn_peer_is_trusted_proxy($remoteAddr,$trustedProxies));
$originAllowed=softn_origin_allowed($origin,$manifest['config']['server']['allowedOrigins']??[],$ownOrigin);
if($origin!==null)header('Vary: Origin');
if($origin!==null&&$originAllowed)header('Access-Control-Allow-Origin: '.$origin);
// OPTIONS has no body and does not start a handler. A browser's preflight carries Origin, and only an allowed
// one gets Access-Control-Allow-Origin back, so a foreign page's preflight
// fails in the browser. An OPTIONS with no Origin is not a CORS request at
// all (a probe or a tool), and learns only the methods.
if ($method==='OPTIONS') {
    $allowMethods=$isContainer?'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS':'GET, HEAD, POST, PUT, DELETE, OPTIONS';
    header('Allow: '.$allowMethods);
    header('Access-Control-Allow-Headers: '.softn_preflight_headers($_SERVER['HTTP_ACCESS_CONTROL_REQUEST_HEADERS']??null));
    header('Access-Control-Allow-Methods: '.$allowMethods);
    header('Access-Control-Max-Age: 600');
    http_response_code(204); exit;
}
if(!$originAllowed)reply(403,['error'=>'Origin not allowed.','code'=>'origin_not_allowed']);
// Block cross-site mutating requests that omit Origin (e.g. cookie-bearing CSRF).
if($origin===null&&in_array($method,['POST','PUT','PATCH','DELETE'],true)&&strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE']??''))==='cross-site') {
    reply(403,['error'=>'Cross-site request refused.','code'=>'origin_not_allowed']);
}
header('Access-Control-Expose-Headers: ETag, X-SoftN-Poll-Interval, Retry-After, Allow');
// HEAD on a GET route is that GET with the body left off the answer, as on
// the Rust host: the runner is asked for the GET. It was refused here, 405.
$head=$method==='HEAD';if($head)$method='GET';
$route=null;
if($isContainer) {
    if(!softn_container_route_matches($manifest,$path))reply(404,['error'=>'Endpoint not found.','code'=>'not_found']);
    if(!in_array($method,['GET','POST','PUT','PATCH','DELETE'],true)) {
        header('Allow: GET, HEAD, POST, PUT, PATCH, DELETE');
        reply(405,['error'=>'Method not allowed.','code'=>'method_not_allowed']);
    }
} else {
    $routes=$manifest['server']['routes']??[];
    // A path nobody declared is not found, whatever the method; a declared path
    // asked with a method it does not declare is 405, as the Rust host answers
    // it. That used to be 404 here, as though the path were not there, and a
    // method this host does not serve was 405 even where there was no such path.
    $declared=$path==='/api/meta'?['GET']:[];
    foreach(is_array($routes)?$routes:[] as $r) {
        if(!is_array($r)||($r['path']??null)!==$path||!is_string($r['method']??null))continue;
        $declared[]=$r['method'];
        if($route===null&&$r['method']===$method)$route=$r;
    }
    if($declared===[])reply(404,['error'=>'Endpoint not found.','code'=>'not_found']);
    if(!in_array($method,['GET','POST','PUT','DELETE'],true)||($route===null&&!($path==='/api/meta'&&$method==='GET'))) {
        $allow=softn_allowed_methods($declared);if($allow!=='')header('Allow: '.$allow);
        reply(405,['error'=>'Method not allowed.','code'=>'method_not_allowed']);
    }
}
// Only HTTP metadata from Apache is trusted. Never accept a caller's client_ip,
// upload flags, executable path or script source. X-Forwarded-For is read only
// from a peer the operator listed in private/config.json trustedProxies
// (client-ip.php); with none listed, the client is REMOTE_ADDR.
$clientIp=softn_client_ip($remoteAddr,$_SERVER['HTTP_X_FORWARDED_FOR']??null,$trustedProxies);
$rateKey=softn_rate_key($clientIp);
// A bucket the runner has refused this minute is answered here, before the
// body is read: no worker slot, no photo decode, no runner process. The runner
// leaves the note and stays the one that counts (request-worker.mjs
// markLimited); the Rust host checks its limit at this point too.
if(is_file(softn_rate_marker($backend,$rateKey,time()))){header('Retry-After: '.softn_retry_after(time()));reply(429,['error'=>'Too many requests.','code'=>'rate_limited']);}
$upload=!$isContainer&&($route['upload']??null)==='photo' && $method==='POST';
$limit=$isContainer
    ?softn_body_limit(null,$manifest['config']['server']['maxBodySize']??2*1024*1024,false)
    :softn_body_limit($route['maxBodySize']??null,$manifest['config']['server']['maxBodySize']??null,$upload);
if($limit===null)reply(503,['error'=>'Invalid body limit configuration.']);
if ((int)($_SERVER['CONTENT_LENGTH']??0)>$limit) reply(413,['error'=>'Request too large.','code'=>'payload_too_large']);
$raw=file_get_contents('php://input',false,null,0,$limit+1);
if ($raw===false || strlen($raw)>$limit) reply(413,['error'=>'Request too large.','code'=>'payload_too_large']);
$rebuiltMultipartCt=null;
if($isContainer && $raw==='' && str_starts_with(strtolower((string)($_SERVER['CONTENT_TYPE']??'')),'multipart/form-data')) {
    $mpBoundary='softn-mp-'.bin2hex(random_bytes(12));
    $mpBuf='';
    $mpAppend=static function(string $chunk) use (&$mpBuf,$limit): void {
        if(strlen($mpBuf)+strlen($chunk)>$limit) reply(413,['error'=>'Request too large.','code'=>'payload_too_large']);
        $mpBuf.=$chunk;
    };
    $mpEsc=static fn(string $s): string => strtr($s,["\r"=>'',"\n"=>'',"\0"=>'','\\'=>'\\\\','"'=>'\"']);
    $mpField=static function(string $k,$v) use (&$mpField,$mpAppend,$mpBoundary,$mpEsc): void {
        if(is_array($v)){foreach($v as $subK=>$subV)$mpField($k.'['.(string)$subK.']',$subV);return;}
        $mpAppend("--$mpBoundary\r\nContent-Disposition: form-data; name=\"".$mpEsc($k)."\"\r\n\r\n".(string)$v."\r\n");
    };
    foreach($_POST as $pk=>$pv)$mpField((string)$pk,$pv);
    $mpFile=static function(string $field,$name,$type,$tmp,$err) use (&$mpFile,$mpAppend,$mpBoundary,$mpEsc,$limit,&$mpBuf): void {
        if(is_array($tmp)){
            foreach($tmp as $sk=>$st){
                $mpFile($field.'['.(string)$sk.']',is_array($name)?($name[$sk]??''):'',is_array($type)?($type[$sk]??'application/octet-stream'):'application/octet-stream',$st,is_array($err)?($err[$sk]??UPLOAD_ERR_NO_FILE):UPLOAD_ERR_NO_FILE);
            }
            return;
        }
        $errCode=(int)$err;
        if($errCode===UPLOAD_ERR_NO_FILE)return;
        if($errCode===UPLOAD_ERR_INI_SIZE||$errCode===UPLOAD_ERR_FORM_SIZE) reply(413,['error'=>'Request too large.','code'=>'payload_too_large']);
        if($errCode!==UPLOAD_ERR_OK||!is_string($tmp)||$tmp===''||!is_uploaded_file($tmp)) reply(400,['error'=>'File upload failed.','code'=>'invalid_request']);
        $sz=@filesize($tmp);
        if($sz===false||$sz<0||strlen($mpBuf)+$sz>$limit) reply(413,['error'=>'Request too large.','code'=>'payload_too_large']);
        $bytes=@file_get_contents($tmp);
        if(!is_string($bytes)) reply(400,['error'=>'Could not read uploaded file.','code'=>'invalid_request']);
        $safeType=trim((string)preg_replace('/[\r\n\0]+/','',(string)($type?:'application/octet-stream')));
        if($safeType==='')$safeType='application/octet-stream';
        $mpAppend("--$mpBoundary\r\nContent-Disposition: form-data; name=\"".$mpEsc($field)."\"; filename=\"".$mpEsc((string)$name)."\"\r\nContent-Type: $safeType\r\n\r\n");
        $mpAppend($bytes);
        $mpAppend("\r\n");
    };
    foreach($_FILES as $fk=>$fi){if(is_array($fi))$mpFile((string)$fk,$fi['name']??'',$fi['type']??'application/octet-stream',$fi['tmp_name']??'',$fi['error']??UPLOAD_ERR_NO_FILE);}
    $mpAppend("--$mpBoundary--\r\n");
    $raw=$mpBuf;
    $rebuiltMultipartCt="multipart/form-data; boundary=$mpBoundary";
}
$body=null;
if(!$isContainer) {
    // A body of any other type is refused, as on the Rust host. PHP reads a
    // multipart POST into $_POST and $_FILES before this script runs and leaves
    // php://input empty, so such a body reached the handler as {} with a 200.
    $sent=$raw!==''||(int)($_SERVER['CONTENT_LENGTH']??0)>0||$_POST!==[]||$_FILES!==[];
    if ($sent && strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE']??'')[0]))!=='application/json') reply(415,['error'=>'Use application/json','code'=>'unsupported_media_type']);
    $body=softn_request_body($raw);
    if ($body===null) reply(400,['error'=>'Request body must be a JSON object','code'=>'invalid_request']);
}
// proc_close as well: with it alone disabled the request ran, and then died
// in the clean-up below with its answer unsent.
foreach(['proc_open','proc_get_status','proc_terminate','proc_close'] as $needed)
    if (!function_exists($needed)) reply(503,['error'=>'This host must enable PHP process execution (proc_open, proc_get_status, proc_terminate, proc_close).','code'=>'backend_unavailable','diagnostic'=>'php_process_functions']);
$backend=realpath($backend);
// Before anything is said about setup: an operator told to run setup first
// did, and so made the key and the database in a directory the web server
// serves, to be told only afterwards that the directory had to move.
if ($backend && softn_backend_is_public($backend,$_SERVER)) reply(503,['error'=>'The backend must be outside the public document root.','code'=>'backend_unavailable','diagnostic'=>'backend_public']);
// A private/ this account cannot look into was made by another one (setup
// run as root, say). "Run setup first" was the answer, to an operator who had.
if ($backend && is_dir($backend.'/private') && !is_readable($backend.'/private')) reply(503,['error'=>'The private backend folder belongs to another account than the one this web server runs PHP as. Run setup as that account.','code'=>'backend_unavailable','diagnostic'=>'private_permissions']);
// softn-runner where the backend carries it, else Node (request.php
// softn_runner_choice); setup makes either one executable.
$runner=$backend?softn_runner_choice($backend,$operator):null;
if (!$backend || !is_file($backend.'/private/config.json') || !is_executable($runner['binary'])) reply(503,['error'=>'Run the private backend setup first.','code'=>'backend_unavailable','diagnostic'=>'setup_required']);
// How many requests may run at once, each a runner process (request.php
// softn_workers: the manifest's, under the operator's `workers` when set). A
// slot file setup did not make is made here.
$workers=softn_workers($manifest,$operator);
// With every slot held the request waits for one, briefly, and only then is
// told the server is busy; unless enough are waiting already, and then it
// is told at once, as every request was (request.php: SOFTN_SLOT_WAIT_MS
// for how long, softn_slot_waiters for how many, and why both). The fifth
// call of a page that made five as it loaded was a 503. The wait is here,
// after everything that is refused without a runner (origin, path, method,
// a limited bucket, size, type and body), so that only a request a runner
// would be started for waits; and before the photo is decoded, so that no
// more are decoded at once than there are slots. Nothing has been counted
// yet, and nothing is: a request that gives up was never started.
$slotWaiters=is_array($operator)?($operator['slotWaiters']??null):null;
$waiters=softn_slot_waiters($slotWaiters,$workers);
// Under php-fpm nobody waits unless the operator wrote a number: its stock
// pool is one child more than the workers, and that child has to stay free
// to refuse with. The pool is handed no status to be judged by (null), and
// fpm_get_status() is not called here: where it was tried it ended php-fpm
// 8.3.6 children with SIGSEGV, in some runs, when requests called it
// together (request.php softn_pool_has_room says where and how often). An operator who wrote a number has said what their
// pool can hold, and is taken at their word, under php-fpm too.
if(!softn_slot_waiters_set($slotWaiters)&&!softn_pool_has_room(PHP_SAPI,null))$waiters=0;
['slot'=>$slot,'usable'=>$slotsUsable,'waited'=>$slotWait]=softn_worker_slot($backend.'/private',$workers,SOFTN_SLOT_WAIT_MS,$waiters);
if(!$slot&&!$slotsUsable)reply(503,['error'=>'The private backend folder is not writable by the account this web server runs PHP as. Run setup as that account.','code'=>'backend_unavailable','diagnostic'=>'private_permissions']);
if(!$slot)reply(503,['error'=>'The server is busy. Please retry.','code'=>'database_busy']);
// The bucket may have been refused while this request stood waiting (the
// others of a flood were served and counted in the meantime). Looked at
// again, it is answered as it would have been on arrival, and no runner is
// started to say the same.
if($slotWait>=1&&is_file(softn_rate_marker($backend,$rateKey,time()))){flock($slot,LOCK_UN);fclose($slot);header('Retry-After: '.softn_retry_after(time()));reply(429,['error'=>'Too many requests.','code'=>'rate_limited']);}
// `body` marks where the body's own text goes (softn_runner_input); the
// decoded copy is only for the photo adapter below.
if($isContainer) {
    $https=softn_request_is_https($_SERVER,softn_peer_is_trusted_proxy($remoteAddr,$trustedProxies));
    $containerHeaders=softn_request_headers($_SERVER,true);
    if($rebuiltMultipartCt!==null){$containerHeaders['content-type']=$rebuiltMultipartCt;$containerHeaders['content-length']=(string)strlen($raw);}
    $request=['path'=>$path,'method'=>$method,'queryString'=>(string)($_SERVER['QUERY_STRING']??''),
        'query'=>(object)softn_query((string)($_SERVER['QUERY_STRING']??'')),
        'headers'=>(object)$containerHeaders,'body'=>null,
        'bodyBase64'=>$raw===''?'':base64_encode($raw),
        'host'=>(string)($_SERVER['HTTP_HOST']??'localhost'),'https'=>$https,
        'client_ip'=>$clientIp,'rate_key'=>$rateKey];
    $bodyJson='{}';
} else {
    $request=['path'=>$path,'method'=>$method,'query'=>(object)softn_query((string)($_SERVER['QUERY_STRING']??'')),
        'headers'=>(object)softn_request_headers($_SERVER),'body'=>null,
        'client_ip'=>$clientIp,'rate_key'=>$rateKey,'photos'=>extension_loaded('gd')];
    $bodyJson=$raw===''?'{}':$raw;
}
if($upload) {
    // A stock Debian or Ubuntu PHP has no GD: say which package, and give the answer a code like every other.
    if(!extension_loaded('gd'))reply(503,['error'=>'Enable the PHP GD extension for photo uploads (Debian/Ubuntu: the php-gd package).','code'=>'backend_unavailable','diagnostic'=>'php_gd']);
    require_once $backend.'/photos.php';
    // A photo this host will not take is still a request the caller made: the
    // runner counts it against their rate limit and answers the refusal. It
    // was answered here, with a worker slot held and the image decoded, and
    // never counted, so refused uploads could keep every slot busy for ever.
    try{$request['upload']=sanitize_photo($body->data_url??null);}
    catch(Throwable $e){$request['refused']='photo';}
    // The image itself is not sent on, taken or refused.
    $bodyJson='{}';
}
$process=null;$pipes=[];$errors='';$exitCode=null;
try {
    // Array command bypasses the shell; no request data becomes an argument.
    $process=proc_open($runner['command'],
        [0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,$backend,
        softn_runner_environment($backend,$operator));
    if(!is_resource($process))throw new RuntimeException('spawn');
    foreach($pipes as $pipe)stream_set_blocking($pipe,false);
    // Invalid UTF-8 in a header or the query becomes U+FFFD rather than failing the request.
    // Text goes through as itself: escaped to \uXXXX, a 2 MiB body of
    // two-byte characters was 6 MB by the time the runner measured it, and
    // was refused there with "please retry". The body goes through as the
    // text the client sent, for the same reason (softn_runner_input).
    $input=softn_runner_input($request,$bodyJson);$offset=0;$output='';$errorBytes=0;
    $deadline=hrtime(true)+25_000_000_000;
    while(true) {
        if(hrtime(true)>$deadline)throw new RuntimeException('timeout');
        $read=[];foreach([1,2] as $i)if(is_resource($pipes[$i])&&!feof($pipes[$i]))$read[]=$pipes[$i];
        $write=is_resource($pipes[0])?[$pipes[0]]:[];$except=[];
        if($read || $write){$ready=@stream_select($read,$write,$except,0,20000);if($ready===false)usleep(5000);}else usleep(10000);
        foreach($write as $pipe) {
            $n=fwrite($pipe,substr($input,$offset,65536));if($n===false)throw new RuntimeException('write');$offset+=$n;
            if($offset===strlen($input)){fclose($pipes[0]);$pipes[0]=null;}
        }
        foreach($read as $pipe) {
            $chunk=fread($pipe,65536);if($chunk===false)throw new RuntimeException('read');
            if($pipe===$pipes[1])$output.=$chunk;else{$errorBytes+=strlen($chunk);if(strlen($errors)<4096)$errors.=substr($chunk,0,4096-strlen($errors));}
            $maxOutputBytes=$isContainer?24*1024*1024+64:3*1024*1024+64;
            if(strlen($output)>$maxOutputBytes || $errorBytes>65536)throw new RuntimeException('output limit');
        }
        $status=proc_get_status($process);
        if(!$status['running']) {
            if($exitCode===null)$exitCode=$status['exitcode'];
            if(feof($pipes[1])&&feof($pipes[2]))break;
        }
    }
    if($exitCode!==0)throw new RuntimeException('runner failure');
    $result=softn_runner_result($output);
    if($result===null)throw new RuntimeException('protocol');
} catch(Throwable $e) {
    // Which step failed, as one of a fixed set of words: never what it said.
    $reason=in_array($e->getMessage(),['spawn','timeout','write','read','output limit','runner failure','protocol'],true)?str_replace(' ','_',$e->getMessage()):($e instanceof JsonException?'request_encoding':'unexpected');
    $result=['status'=>503,'body'=>json_encode(['error'=>'The request could not be completed. Please retry.','code'=>'runner_unavailable','diagnostic'=>$reason])];
    $errors="softn: runner $reason".($exitCode===null||$exitCode===0?'':" (exit $exitCode)")."\n".$errors;
} finally {
    if(is_resource($process)) {
        if(proc_get_status($process)['running'])proc_terminate($process,9);
        foreach($pipes as $pipe)if(is_resource($pipe))fclose($pipe);
        proc_close($process);
    }
    flock($slot,LOCK_UN);fclose($slot);
}
// What failed, for whoever runs this host: the runner's own line naming the
// handler or startup stage and its reason (wasm-host.mjs logFailure), and
// the step that failed here. It goes to PHP's error log and nowhere else.
if($errors!==''&&function_exists('error_log'))foreach(softn_log_lines($errors) as $line)error_log('softn-host '.$method.' '.$path.': '.$line);
// The host's own refusal says when to come back, as the Rust host does.
if($result['status']===429&&is_file(softn_rate_marker($backend,$rateKey,time())))header('Retry-After: '.softn_retry_after(time()));
if(isset($result['bodyRaw'])) {
    $containerStatus=(int)$result['status'];
    if($containerStatus<200||$containerStatus>599)$containerStatus=500;
    if(isset($result['headers'])&&is_array($result['headers'])) {
        $replacedCt=false;
        $replacedCc=false;
        $emittedHeaders=0;
        foreach($result['headers'] as $pair) {
            if($emittedHeaders>=128)break;
            if(!is_array($pair)||count($pair)<2)continue;
            $k=trim((string)$pair[0]);$v=(string)preg_replace('/[\x00-\x1F\x7F]+/','',(string)$pair[1]);
            $lk=strtolower($k);
            // What a backend may not set, as on the Rust host (request.php).
            if($k===''||softn_container_header_withheld($lk))continue;
            if(strlen($k)>256||strlen($v)>8192||!preg_match('/^[A-Za-z0-9!#$%&\'*+.^_`|~-]+$/',$k))continue;
            if($lk==='location') {
                // Only permit Location on 201 or 3xx (prevents Apache CGI/FastCGI local redirect on 200),
                // and allow only safe relative paths (no scheme/backslash/protocol-relative) or explicit http(s) URLs.
                if($containerStatus!==201&&($containerStatus<300||$containerStatus>399))continue;
                $lv=ltrim($v);
                if($lv==='')continue;
                $beforeQuery=strtok($lv,'?#');
                if($beforeQuery===false)$beforeQuery=$lv;
                if(preg_match('/^https?:\/\//i',$lv)===1) {
                    // Explicit http(s) URL allowed; reject backslashes in authority/path.
                    if(str_contains($beforeQuery,'\\'))continue;
                } else {
                    // Relative target: forbid protocol-relative, any scheme (including whitespace/case variants), and backslashes before ?/#.
                    if(str_starts_with($lv,'//')||str_contains($beforeQuery,'\\')||preg_match('/^[a-zA-Z][a-zA-Z0-9+.-]*:/',$beforeQuery)===1)continue;
                }
            }
            if($lk==='set-cookie') {
                // Prevent cross-subdomain cookie tossing (`Domain=...`), oversized/malformed cookies,
                // invalid RFC 6265bis prefixes (`__Host-`/`__Secure-`), and insecure `SameSite=None`.
                if(strlen($v)>4096)continue;
                $cookieParts=explode(';',$v);
                $nv=trim($cookieParts[0]);
                $eq=strpos($nv,'=');
                if($eq===false||$eq===0)continue;
                $cookieName=trim(substr($nv,0,$eq));
                if($cookieName===''||!preg_match('/^[!#$%&\'*+\-.^_`|~0-9A-Za-z]+$/',$cookieName))continue;
                $hasDomain=false;$hasSameSite=false;$sameSiteNone=false;$hasSecure=false;$hasRootPath=false;$pathCount=0;
                for($ci=1,$cn=count($cookieParts);$ci<$cn;$ci++) {
                    $attrRaw=trim($cookieParts[$ci]);
                    if($attrRaw==='')continue;
                    $attrPair=explode('=',$attrRaw,2);
                    $attrName=strtolower(trim($attrPair[0]));
                    $attrVal=isset($attrPair[1])?trim($attrPair[1]):'';
                    if($attrName==='domain'){$hasDomain=true;break;}
                    if($attrName==='secure')$hasSecure=true;
                    if($attrName==='path'){$pathCount++;$hasRootPath=($attrVal==='/');}
                    if($attrName==='samesite'){$hasSameSite=true;if(strtolower($attrVal)==='none')$sameSiteNone=true;}
                }
                if($hasDomain)continue;
                $isHttps=softn_request_is_https($_SERVER,softn_peer_is_trusted_proxy($remoteAddr,$trustedProxies));
                if(stripos($cookieName,'__Host-')===0&&(!$hasSecure||!$isHttps||!$hasRootPath||$pathCount!==1))continue;
                if(stripos($cookieName,'__Secure-')===0&&(!$hasSecure||!$isHttps))continue;
                if($sameSiteNone&&!$hasSecure)continue;
                if(!$hasSameSite)$v.='; SameSite=Lax';
            }
            if($lk==='content-type') {
                $mediaType=strtolower(trim(explode(';',$v,2)[0]));
                if(preg_match('/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:1\.[0-5])?$|^text\/(?:j|live)script$/',$mediaType)===1) {
                    $v='text/plain; charset=utf-8';
                }
                if(!$replacedCt){header($k.': '.$v,true);$replacedCt=true;$emittedHeaders++;}
                continue;
            }
            if($lk==='cache-control') {
                if(!$replacedCc){header($k.': '.$v,true);$replacedCc=true;$emittedHeaders++;}
                continue;
            }
            header($k.': '.$v,false);
            $emittedHeaders++;
        }
    }
    http_response_code($containerStatus);if(!$head&&$containerStatus!==204&&$containerStatus!==304)echo $result['bodyRaw'];
    exit;
}
$responseBody=$result['body'];
// Always run the authenticated handler first, including on conditional polls.
// No server-side user-response cache and no bypass of revocation checks.
if(($route['poll']??false)===true && $method==='GET' && $result['status']===200) {
    $etag='"'.hash('sha256',$responseBody).'"';
    header('ETag: '.$etag);header('X-SoftN-Poll-Interval: 5000');
    if(softn_etag_matches((string)($_SERVER['HTTP_IF_NONE_MATCH']??''),$etag)){http_response_code(304);exit;}
}
http_response_code($result['status']);if(!$head)echo $responseBody;
