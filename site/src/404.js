import { $, chrome } from './common.js'
chrome('')
$('#app').innerHTML = `<section class="hero"><div class="wrap"><pre style="display:inline-block"><span class="c">$ curl worgl${location.pathname}</span>
<span class="bad">404</span> not found · this page melted away</pre><p class="sub">Nothing at this address.</p><a class="btn" href="/">home</a></div></section>`
